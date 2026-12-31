import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {type BacklogData, backlogFrom} from '../backlog';
import type {AgentResult, AgentRunOptions, CommandResult} from '../ports';
import {localStateFor} from '../adapters';
import {mergeConfig} from '../config';
import {AutomationRunner} from './runner';
import type {SandboxStart} from '../ports';
import type {WorkspaceSandbox} from './worktree-workspace';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const fail: AgentResult = {exitCode: 1, signal: null, output: '', timedOut: false};
const map = {roots: ['src'], folders: ['src/checks', 'src/loop']};
const ticket = (path: string) => ({priority: 'P1', status: 'not_started', body: `## Knock-on\n\`${path}\`\n`});
const data: BacklogData = {
  features: {
    tk_a: ticket('src/checks/a.ts'),
    tk_b: ticket('docs/b.md'),
    tk_c: ticket('src/checks/c.ts'),
  },
};
const only = (...ids: string[]): BacklogData => ({
  features: Object.fromEntries(Object.entries(data.features).filter(([id]) => ids.includes(id))),
});

const ok = (stdout = ''): CommandResult => ({stdout, stderr: '', exitCode: 0});

function setup(parallelism: number, tickets: BacklogData, agent: (o: AgentRunOptions) => Promise<AgentResult>, git: (cmd: string) => string = () => '', capture: (cmd: string) => CommandResult = () => ok(), sandbox?: WorkspaceSandbox) {
  const root = mkdtempSync(join(tmpdir(), 'forger-parallel-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'), {recursive: true});
  const config = mergeConfig({parallelism, limits: {pauseBetweenIterations: 0, pauseAfterFailure: 0, killGraceSeconds: 0, maxStallIterations: 99}});
  const captured: string[] = [];
  const calls: AgentRunOptions[] = [];
  let live = 0;
  let peak = 0;
  const runner = new AutomationRunner(root, config, backlogFrom(() => tickets, config), {stateStore: localStateFor(root, config), 
    agent: {
      run: async o => {
        calls.push(o);
        peak = Math.max(peak, ++live);
        try {
          return await agent(o);
        } finally {
          live--;
        }
      },
    },
    gitRunner: git,
    gitCapture: cmd => {
      captured.push(cmd);
      return capture(cmd);
    },
    folderMap: map,
    sandbox,
    sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 2))),
  });
  return {runner, root, calls, captured, peak: () => peak};
}

const slow = async (): Promise<AgentResult> => {
  await new Promise(r => setTimeout(r, 20));
  return fail;
};

describe('parallelism 1', () => {
  test('runs one worker at a time in the main checkout, with no worktree', async () => {
    const t = setup(1, data, slow);
    await t.runner.run(2);
    expect(t.peak()).toBe(1);
    expect(t.calls.map(c => c.cwd)).toEqual([t.root, t.root]);
    expect(t.captured).toEqual([]);
  });
});

describe('parallelism 2', () => {
  test('a fetch that fails when a worker is placed is waited out and halts nothing', async () => {
    let fetches = 0;
    const capture = (cmd: string): CommandResult => {
      if (cmd.startsWith("git fetch origin 'main'") && ++fetches > 1 && fetches < 4) return {stdout: '', stderr: 'timed out after 120s', exitCode: 124};
      return ok();
    };
    const t = setup(2, only('tk_a', 'tk_b'), slow, () => '', capture);
    await t.runner.run(2);
    expect(t.calls.map(c => c.cwd.split('/').pop()).sort()).toEqual(['tk_a', 'tk_b']);
    expect(t.calls.every(c => !c.abort?.aborted)).toBe(true);
    expect(existsSync(join(t.root, '.forger', 'HALT'))).toBe(false);
    const log = readFileSync(join(t.root, '.forger', 'work.log'), 'utf-8');
    expect(log).toContain('waiting 15s');
    expect(log).toContain('waiting 30s');
  });

  test('a remote that never answers ends a bounded run as unreachable, with no halt', async () => {
    const t = setup(2, only('tk_a'), slow, () => '', cmd => (cmd.startsWith('git fetch') ? {stdout: '', stderr: 'timed out after 120s', exitCode: 124} : ok()));
    expect(await t.runner.run(1)).toBe(false);
    expect(t.calls).toEqual([]);
    expect(existsSync(join(t.root, '.forger', 'HALT'))).toBe(false);
    expect(readFileSync(join(t.root, '.forger', 'events.jsonl'), 'utf-8')).toContain('"unreachable"');
  }, 30_000);

  test('the runner takes each worker\'s workspace from the sandbox, not from git', async () => {
    const prepared: string[] = [];
    const cleaned: string[] = [];
    const fake: WorkspaceSandbox = {
      prepare: r => (prepared.push(r.ticket), {ok: true, ticket: r.ticket, path: `/sandbox/${r.ticket}`}),
      cleanup: r => (cleaned.push(r.ticket), null),
    };
    const t = setup(2, only('tk_a', 'tk_b'), slow, () => '', () => ok(), fake);
    await t.runner.run(2);
    expect(prepared.sort()).toEqual(['tk_a', 'tk_b']);
    expect(cleaned.sort()).toEqual(['tk_a', 'tk_b']);
    expect(t.calls.map(c => c.cwd).sort()).toEqual(['/sandbox/tk_a', '/sandbox/tk_b']);
    expect(t.captured.some(c => c.includes('worktree'))).toBe(false);
  });

  test('removes the branch of a merged ticket once its worktree is gone', async () => {
    const commands: string[] = [];
    const git = (cmd: string): string => {
      commands.push(cmd);
      if (cmd.includes('for-each-ref')) return 'feat/tk_a';
      if (cmd.includes("rev-parse 'refs/heads/feat/tk_a'")) return 'h1';
      if (cmd.startsWith("gh pr list --state all --head 'feat/tk_a'")) return JSON.stringify([{state: 'MERGED', headRefOid: 'h1'}]);
      return '';
    };
    const fake: WorkspaceSandbox = {
      prepare: r => ({ok: true, ticket: r.ticket, path: `/sandbox/${r.ticket}`}),
      cleanup: () => (commands.push('cleanup'), null),
    };
    const t = setup(2, only('tk_a'), slow, git, () => ok(), fake);
    await t.runner.run(1);
    const deleted = commands.findIndex(c => c.endsWith("branch -D 'feat/tk_a'"));
    expect(deleted).toBeGreaterThan(commands.indexOf('cleanup'));
  });

  test('starts two compatible tickets together, each in its own worktree', async () => {
    const t = setup(2, only('tk_a', 'tk_b'), slow);
    await t.runner.run(2);
    expect(t.peak()).toBe(2);
    expect(t.calls.map(c => c.cwd).sort()).toEqual([
      join(t.root, '.forger', 'worktrees', 'tk_a'),
      join(t.root, '.forger', 'worktrees', 'tk_b'),
    ]);
    expect(t.calls[0]?.prompt).toContain('## Your worktree');
  });

  test('starts one when the next ticket conflicts with the running one', async () => {
    const t = setup(2, only('tk_a', 'tk_c'), slow);
    await t.runner.run(2);
    expect(t.peak()).toBe(1);
    expect(t.calls).toHaveLength(2);
  });

  test('records each pair the rule judged, once, for the measures', async () => {
    const t = setup(2, only('tk_a', 'tk_c'), slow);
    await t.runner.run(2);
    const lines = readFileSync(join(t.root, '.forger', 'output', 'schedule-decisions.jsonl'), 'utf-8').trim().split('\n').map(l => JSON.parse(l));
    const key = (l: {ticket: string; other: string; verdict: string; reason: string}) => `${l.ticket}>${l.other}:${l.verdict}:${l.reason}`;
    expect(lines.map(key)).toContain('tk_c>tk_a:serial:same-folder');
    expect(new Set(lines.map(key)).size).toBe(lines.length);
  });

  test('takes the compatible ticket past a conflicting one in the order', async () => {
    const t = setup(2, data, slow);
    await t.runner.run(2);
    expect(t.peak()).toBe(2);
    expect(t.calls.map(c => c.cwd.split('/').pop()).sort()).toEqual(['tk_a', 'tk_b']);
  });

  test('a HALT stops new starts and ends the running workers after the grace', async () => {
    let aborted = 0;
    const t = setup(2, only('tk_a', 'tk_b'), o =>
      new Promise<AgentResult>(resolve => {
        o.abort?.addEventListener('abort', () => {
          aborted++;
          resolve(fail);
        });
      })
    );
    const done = t.runner.run(5);
    while (t.calls.length < 2) await new Promise(r => setTimeout(r, 2));
    writeFileSync(join(t.root, '.forger', 'HALT'), 'Halted: test');
    await done;
    expect(aborted).toBe(2);
    expect(t.calls).toHaveLength(2);
  });

  test('a branch that still conflicts with base ends as conflict and is dropped', async () => {
    let spawned = false;
    const git = (cmd: string): string => {
      const c = cmd.replace(/^git -C '[^']*' /, 'git ');
      if (c === 'git reflog --format=%gs') return spawned ? 'checkout: moving from main to feat/tk_a\nold' : 'old';
      if (c === "git ls-remote --heads origin 'feat/tk_a'") return 'ccc';
      return '';
    };
    const capture = (cmd: string): CommandResult => {
      if (cmd.includes(' rebase ') && !cmd.includes('--abort')) return {stdout: '', stderr: 'CONFLICT', exitCode: 1};
      if (cmd.includes('diff --name-only')) return ok('src/checks/a.ts\n');
      return ok();
    };
    const t = setup(2, only('tk_a'), async () => {
      spawned = true;
      return fail;
    }, git, capture);
    await t.runner.run(1);
    const state = JSON.parse(readFileSync(join(t.root, '.forger', 'state.json'), 'utf-8'));
    expect(state.last_error).toContain('still conflicts with main');
    expect(state.last_error).toContain('src/checks/a.ts');
    expect(state.consecutive_failures).toBe(1);
    expect(t.captured.some(c => c.includes('rebase --abort'))).toBe(true);
    expect(t.captured).toContain(`git branch -D 'feat/tk_a'`);
    expect(t.captured).toContain(`git push origin --delete 'feat/tk_a'`);
    expect(existsSync(join(t.root, '.forger', 'worktrees'))).toBe(false);
  });

  test('a worker whose prompt was not delivered halts on an infrastructure error and is not counted', async () => {
    const t = setup(2, only('tk_a', 'tk_b'), async o =>
      o.cwd.endsWith('tk_a') ? {...fail, inputError: 'the prompt could not be written: ENOSPC'} : slow()
    );
    await t.runner.run(2);
    const state = JSON.parse(readFileSync(join(t.root, '.forger', 'state.json'), 'utf-8'));
    expect(readFileSync(join(t.root, '.forger', 'HALT'), 'utf-8')).toContain('Infrastructure error (delivery)');
    expect(state.status).toBe('halted');
    // tk_b's own failure counts; tk_a's undelivered prompt does not.
    expect(state.consecutive_failures).toBe(1);
  });

  test("git's progress on stderr from a worktree add that exits 0 is no error", async () => {
    const capture = (cmd: string): CommandResult =>
      cmd.includes('worktree add') ? {stdout: '', stderr: "Preparing worktree (new branch 'feat/tk_a')", exitCode: 0} : ok();
    const t = setup(2, only('tk_a'), slow, () => '', capture);
    await t.runner.run(1);
    expect(t.calls).toHaveLength(1);
    expect(readFileSync(join(t.root, '.forger', 'work.log'), 'utf-8')).not.toContain('[ERROR] worktree');
  });

  test('a worktree that cannot be made halts on an infrastructure error naming it, and is not counted', async () => {
    const capture = (cmd: string): CommandResult =>
      cmd.includes('worktree add')
        ? {stdout: '', stderr: "Preparing worktree (new branch 'feat/tk_a')\nfatal: '/x' already exists", exitCode: 128}
        : ok();
    const t = setup(2, only('tk_a', 'tk_b'), slow, () => '', capture);
    await t.runner.run(2);
    const state = JSON.parse(readFileSync(join(t.root, '.forger', 'state.json'), 'utf-8'));
    expect(t.calls).toHaveLength(0);
    expect(state.status).toBe('halted');
    expect(state.consecutive_failures).toBe(0);
    expect(state.failed_iterations).toBe(0);
    expect(state.last_error).toBe("Infrastructure error (worktree): worktree for tk_a: fatal: '/x' already exists");
  });

  test('a pick whose worktree a dead runner left starts its worker there and writes no halt', async () => {
    let root = '';
    const capture = (cmd: string): CommandResult =>
      cmd.includes('worktree list') ? ok(`worktree ${join(root, '.forger', 'worktrees', 'tk_a')}\nHEAD abc\nbranch refs/heads/feat/tk_a\n`) : ok();
    const t = setup(2, only('tk_a'), slow, () => '', capture);
    root = t.root;
    await t.runner.run(1);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.cwd).toBe(join(t.root, '.forger', 'worktrees', 'tk_a'));
    expect(existsSync(join(t.root, '.forger', 'HALT'))).toBe(false);
    expect(t.captured.some(c => c.includes('worktree add'))).toBe(false);
    expect(readFileSync(join(t.root, '.forger', 'work.log'), 'utf-8')).toContain('Using the worktree already at');
  });
});


describe('the install before a worker starts', () => {
  /** A sandbox whose workspace is a real folder holding `lockfiles`; every command it is asked to start is recorded. */
  function installing(lockfiles: Record<string, string>, tracked: string, installOk = true) {
    const work = mkdtempSync(join(tmpdir(), 'forger-install-'));
    dirs.push(work);
    const gitDir = join(work, 'gitdir');
    mkdirSync(gitDir);
    for (const [file, text] of Object.entries(lockfiles)) {
      mkdirSync(join(work, file, '..'), {recursive: true});
      writeFileSync(join(work, file), text);
    }
    const started: SandboxStart[] = [];
    const order: string[] = [];
    const sandbox: WorkspaceSandbox = {
      prepare: r => ({ok: true, ticket: r.ticket, path: work}),
      cleanup: () => null,
      start: spec => {
        started.push(spec);
        order.push('install');
        return {end: () => undefined, result: Promise.resolve({exitCode: installOk ? 0 : 1, signal: null, output: installOk ? '' : 'lockfile out of date', timedOut: false})};
      },
    };
    const git = (cmd: string): string => (cmd.includes('ls-files') ? tracked : cmd.includes('--absolute-git-dir') ? gitDir : '');
    const t = setup(2, only('tk_a'), async () => (order.push('worker'), fail), git, () => ok(), sandbox);
    return {...t, work, gitDir, started, order};
  }

  test('a changed lockfile runs the frozen install before the worker starts', async () => {
    const t = installing({'bun.lock': 'one', 'engine/bun.lock': 'two', 'starters/bun-typescript/bun.lock': 'x', 'tests/fixtures/app/package-lock.json': 'y'}, 'bun.lock\nengine/bun.lock\nstarters/bun-typescript/bun.lock\ntests/fixtures/app/package-lock.json\nsrc/a.ts');
    await t.runner.run(1);
    expect(t.order).toEqual(['install', 'install', 'worker']);
    expect(t.started.map(s => s.args.join(' '))).toEqual(['-c bun install --frozen-lockfile', "-c cd 'engine' && bun install --frozen-lockfile"]);
    expect(t.started.every(s => s.cwd === t.work && s.readOnly === false)).toBe(true);
    expect(JSON.parse(readFileSync(join(t.gitDir, 'forger-installed.json'), 'utf-8'))).toEqual({
      'bun.lock': expect.stringMatching(/^[0-9a-f]{64}$/),
      'engine/bun.lock': expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  test('an unchanged lockfile runs no install', async () => {
    const t = installing({'bun.lock': 'one'}, 'bun.lock');
    await t.runner.run(1);
    expect(t.started.length).toBe(1);
    await t.runner.run(1);
    expect(t.started.length).toBe(1);
    writeFileSync(join(t.work, 'bun.lock'), 'two');
    await t.runner.run(1);
    expect(t.started.length).toBe(2);
  });

  test('a failed install ends the run as a failed run without a halt', async () => {
    const t = installing({'bun.lock': 'one'}, 'bun.lock', false);
    await t.runner.run(1);
    expect(t.calls).toEqual([]);
    expect(existsSync(join(t.root, '.forger', 'HALT'))).toBe(false);
    const state = JSON.parse(readFileSync(join(t.root, '.forger', 'state.json'), 'utf-8'));
    expect(state.failed_iterations).toBe(1);
    expect(state.last_error).toContain('bun install --frozen-lockfile');
    expect(existsSync(join(t.gitDir, 'forger-installed.json'))).toBe(false);
  });

  test("the install runs through the worker's runner, not the engine's", async () => {
    const t = installing({'bun.lock': 'one'}, 'bun.lock');
    const ran: string[] = [];
    const git = (cmd: string): string => (ran.push(cmd), cmd.includes('ls-files') ? 'bun.lock' : cmd.includes('--absolute-git-dir') ? t.gitDir : '');
    const again = setup(2, only('tk_a'), async () => fail, git, c => (ran.push(c), ok()), {prepare: r => ({ok: true, ticket: r.ticket, path: t.work}), cleanup: () => null, start: spec => (t.started.push(spec), {end: () => undefined, result: Promise.resolve({exitCode: 0, signal: null, output: '', timedOut: false})})});
    t.started.length = 0;
    await again.runner.run(1);
    expect(t.started.length).toBe(1);
    expect(ran.some(c => c.includes('frozen-lockfile'))).toBe(false);
  });

  test('no install runs when no ticket is picked', async () => {
    const t = installing({'bun.lock': 'one'}, 'bun.lock');
    const none = setup(2, {features: {}}, async () => fail, () => '', () => ok(), {prepare: r => ({ok: true, ticket: r.ticket, path: t.work}), cleanup: () => null, start: spec => (t.started.push(spec), {end: () => undefined, result: Promise.resolve({exitCode: 0, signal: null, output: '', timedOut: false})})});
    await none.runner.run(1);
    expect(t.started).toEqual([]);
  });
});
