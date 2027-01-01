import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {runSupervised} from './supervise';

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'forger-supervise-'));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitDead(pid: number, ms = 2000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!alive(pid)) return true;
    await Bun.sleep(20);
  }
  return !alive(pid);
}

async function readPid(file: string, ms = 2000): Promise<number> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const n = Number(readFileSync(file, 'utf-8').trim());
      if (n > 0) return n;
    } catch {
      // not written yet
    }
    await Bun.sleep(20);
  }
  throw new Error(`no pid in ${file}`);
}

describe('runSupervised', () => {
  test('returns output and exit code of a worker that finishes', async () => {
    const r = await runSupervised({
      command: 'bash',
      args: ['-c', 'cat; echo done; exit 3'],
      cwd: tmp(),
      input: 'hello\n',
      timeoutMs: 5000,
      graceMs: 500,
    });
    expect(r.timedOut).toBe(false);
    expect(r.exitCode).toBe(3);
    expect(r.signal).toBeNull();
    expect(r.output).toBe('hello\ndone\n');
  });

  test('adds the given variables to the inherited environment', async () => {
    const r = await runSupervised({command: 'bash', args: ['-c', 'echo "$FORGER_ROLE:${PATH:+path}"'], cwd: tmp(), env: {FORGER_ROLE: 'worker'}, input: '', timeoutMs: 5000, graceMs: 500});
    expect(r.output.trim()).toBe('worker:path');
  });

  test("a worker's environment holds none of the quiet test-output switches", async () => {
    const run = (baseEnv?: Record<string, string>) =>
      runSupervised({command: 'bash', args: ['-c', 'echo "[$CLAUDECODE][$REPL_ID][$AGENT][$KEEP]"'], cwd: tmp(), ...(baseEnv ? {baseEnv} : {}), input: '', timeoutMs: 5000, graceMs: 500});
    const quiet = {CLAUDECODE: '1', REPL_ID: 'r', AGENT: 'a', KEEP: 'k'};
    expect((await run(quiet)).output.trim()).toBe('[][][][k]');
    const saved = {...process.env};
    Object.assign(process.env, quiet);
    try {
      expect((await run()).output.trim()).toBe('[][][][k]');
    } finally {
      for (const k of Object.keys(quiet)) if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  test('ends a worker that ignores SIGTERM and its grandchild, and resolves', async () => {
    const dir = tmp();
    const pidFile = join(dir, 'grandchild.pid');
    // The grandchild holds the output pipes, so a run that waited on `close`
    // would never resolve while it lived.
    const script = [
      "trap '' TERM",
      `bash -c "trap '' TERM; while true; do sleep 0.05; done" &`,
      `echo $! > ${pidFile}`,
      'echo started',
      'while true; do sleep 0.05; done',
    ].join('\n');

    const started = Date.now();
    const run = runSupervised({
      command: 'bash',
      args: ['-c', script],
      cwd: dir,
      input: '',
      timeoutMs: 300,
      graceMs: 300,
    });
    const grandchild = await readPid(pidFile);
    const r = await run;

    expect(r.timedOut).toBe(true);
    expect(r.signal).toBe('SIGKILL');
    expect(r.output).toContain('started');
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await waitDead(grandchild)).toBe(true);
  });

  test('an aborted worker that ignores SIGTERM is killed when the grace period ends', async () => {
    const own = new AbortController();
    const run = runSupervised({
      command: 'bash',
      args: ['-c', "trap '' TERM; echo ready; while :; do sleep 0.1; done"],
      cwd: tmp(),
      input: '',
      timeoutMs: 20_000,
      graceMs: 300,
      abort: own.signal,
    });
    await new Promise(r => setTimeout(r, 400));
    own.abort();
    const r = await run;
    expect(r.signal).toBe('SIGKILL');
    expect(r.timedOut).toBe(false);
  });

  test('an abort leaves no grandchild behind when the worker exits before the grace period ends', async () => {
    const dir = tmp();
    const pidFile = join(dir, 'grandchild.pid');
    const own = new AbortController();
    const run = runSupervised({
      command: 'bash',
      args: ['-c', `bash -c "trap '' TERM; echo \\$\\$ > ${pidFile}; while :; do sleep 0.1; done" >/dev/null 2>&1 & wait`],
      cwd: dir,
      input: '',
      timeoutMs: 20_000,
      graceMs: 5000,
      abort: own.signal,
    });
    const grandchild = await readPid(pidFile);
    own.abort();
    const r = await run;
    expect(r.signal).toBe('SIGTERM');
    expect(await waitDead(grandchild)).toBe(true);
  });

  test('a spend stop leaves no grandchild behind when the worker exits before the grace period ends', async () => {
    const dir = tmp();
    const pidFile = join(dir, 'grandchild.pid');
    const run = runSupervised({
      command: 'bash',
      args: ['-c', `bash -c "trap '' TERM; echo \\$\\$ > ${pidFile}; while :; do sleep 0.1; done" >/dev/null 2>&1 & while [ ! -s ${pidFile} ]; do sleep 0.05; done; echo 'cost: 2'; wait`],
      cwd: dir,
      input: '',
      timeoutMs: 20_000,
      graceMs: 5000,
      spendLimitUsd: 1,
      spentUsd: out => (out.includes('cost: 2') ? 2 : null),
    });
    const r = await run;
    expect(r.overSpend).toEqual({limitUsd: 1, spentUsd: 2});
    expect(await waitDead(await readPid(pidFile))).toBe(true);
  });

  test('spend reported on stderr stops the worker as well', async () => {
    const r = await runSupervised({
      command: 'bash',
      args: ['-c', 'echo "cost: 30.00" >&2; sleep 30'],
      cwd: tmp(),
      input: '',
      timeoutMs: 20_000,
      graceMs: 500,
      spendLimitUsd: 18,
      spentUsd: out => {
        const m = [...out.matchAll(/cost: ([\d.]+)/g)].pop();
        return m ? Number(m[1]) : null;
      },
    });
    expect(r.overSpend).toEqual({limitUsd: 18, spentUsd: 30});
    expect(r.output).toContain('spend limit $18 passed');
  });

  test('a worker that exits on SIGTERM takes no SIGKILL', async () => {
    const r = await runSupervised({
      command: 'bash',
      args: ['-c', 'sleep 30 & wait'],
      cwd: tmp(),
      input: '',
      timeoutMs: 200,
      graceMs: 5000,
    });
    expect(r.timedOut).toBe(true);
    expect(r.signal).toBe('SIGTERM');
    expect(r.output).toContain('SIGTERM');
    expect(r.output).not.toContain('SIGKILL');
  });

  test('a run past its deadline is signalled, given the grace period, then ended, and the log records both', async () => {
    const r = await runSupervised({
      command: 'bash',
      args: ['-c', "trap '' TERM; while true; do sleep 0.1; done"],
      cwd: tmp(),
      input: '',
      timeoutMs: 200,
      graceMs: 400,
    });
    expect(r.timedOut).toBe(true);
    expect(r.signal).toBe('SIGKILL');
    const termAt = r.output.indexOf('(SIGTERM)');
    const killAt = r.output.indexOf('(SIGKILL)');
    expect(termAt).toBeGreaterThan(-1);
    expect(killAt).toBeGreaterThan(termAt);
  });

  test('resolves when the worker exits even if a leftover child holds the pipes', async () => {
    const dir = tmp();
    const pidFile = join(dir, 'leftover.pid');
    const started = Date.now();
    const r = await runSupervised({
      command: 'bash',
      args: ['-c', `sleep 30 & echo $! > ${pidFile}; echo bye; exit 0`],
      cwd: dir,
      input: '',
      timeoutMs: 10000,
      graceMs: 500,
      drainMs: 200,
    });
    expect(r.timedOut).toBe(false);
    expect(r.exitCode).toBe(0);
    expect(r.output).toContain('bye');
    expect(Date.now() - started).toBeLessThan(5000);
    process.kill(await readPid(pidFile), 'SIGKILL');
  });

  test('reports a command that cannot start', async () => {
    const r = await runSupervised({
      command: 'forger-no-such-command',
      args: [],
      cwd: tmp(),
      input: '',
      timeoutMs: 1000,
      graceMs: 100,
    });
    expect(r.exitCode).toBe(1);
    expect(r.timedOut).toBe(false);
    expect(r.output).toContain('Error:');
  });
});

describe('runSupervised input delivery', () => {
  // A worker that, like the claude CLI, gives up when its stdin stays empty.
  const impatient = ['-c', 'timeout 1 head -c 8 || echo NO-PROMPT'];

  test('two workers started in the same tick both receive their prompt while the event loop is blocked', async () => {
    const cwd = tmp();
    const runs = ['prompt-a', 'prompt-b'].map(input => runSupervised({command: 'bash', args: impatient, cwd, input, timeoutMs: 5000, graceMs: 200}));
    // What the runner does next: synchronous git and gh calls for the next worker.
    Bun.sleepSync(1500);
    const [a, b] = await Promise.all(runs);
    expect(a).toMatchObject({output: 'prompt-a', inputError: null});
    expect(b).toMatchObject({output: 'prompt-b', inputError: null});
  });

  test('a prompt that cannot be written starts no worker and says why', async () => {
    const cwd = tmp();
    const marker = join(cwd, 'ran');
    const r = await runSupervised({
      command: 'bash',
      args: ['-c', `touch '${marker}'`],
      cwd,
      input: 'prompt',
      timeoutMs: 5000,
      graceMs: 200,
      inputDir: join(cwd, 'missing'),
    });
    expect(r.exitCode).toBe(1);
    expect(r.inputError).toContain('the prompt could not be written');
    expect(existsSync(marker)).toBe(false);
  });

  test('leaves no input file behind', async () => {
    const inputDir = tmp();
    await runSupervised({command: 'bash', args: ['-c', 'cat >/dev/null'], cwd: tmp(), input: 'prompt', timeoutMs: 5000, graceMs: 200, inputDir});
    expect(readdirSync(inputDir)).toEqual([]);
  });

  describe('time limit', () => {
    function clock(jumps: number[]): () => number {
      let t = 0;
      let calls = 0;
      return () => {
        if (calls++ > 0) t += jumps.shift() ?? 10;
        return t;
      };
    }

    test("a run's time limit excludes a suspend between two checks", async () => {
      const r = await runSupervised({
        command: 'bash',
        args: ['-c', 'sleep 0.4'],
        cwd: tmp(),
        input: '',
        timeoutMs: 1000,
        graceMs: 200,
        checkMs: 20,
        now: clock([10, 3_600_000]),
      });
      expect(r.timedOut).toBe(false);
    });

    test('a suspend is logged with its length', async () => {
      const suspends: number[] = [];
      const r = await runSupervised({
        command: 'bash',
        args: ['-c', 'sleep 0.3'],
        cwd: tmp(),
        input: '',
        timeoutMs: 1000,
        graceMs: 200,
        checkMs: 20,
        now: clock([10, 3_600_000]),
        onSuspend: ms => suspends.push(ms),
      });
      expect(suspends).toEqual([3_600_000]);
      expect(r.output).toContain('suspended for 3600s');
    });

    test('a run really over its limit while awake still ends', async () => {
      const r = await runSupervised({
        command: 'bash',
        args: ['-c', 'sleep 5'],
        cwd: tmp(),
        input: '',
        timeoutMs: 100,
        graceMs: 200,
        checkMs: 20,
        now: clock([10, 3_600_000]),
      });
      expect(r.timedOut).toBe(true);
    });
  });
});
