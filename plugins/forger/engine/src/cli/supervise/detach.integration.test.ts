import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {hostname, tmpdir} from 'os';
import {basename, join, resolve} from 'path';

import type {CliDeps} from '../command';
import {main} from '../main';

const dirs: string[] = [];
const spawned: number[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const pid of spawned.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function loop(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-superdetach-')));
  dirs.push(root);
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], {cwd: root});
  mkdirSync(join(root, '.forger', 'tmp'), {recursive: true});
  // An empty backlog: a real supervisor over this loop starts no engine.
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl'}}));
  return root;
}

function hold(root: string, pid: number): void {
  const now = new Date().toISOString();
  writeFileSync(join(root, '.forger', 'tmp', 'supervisor-lease.json'), JSON.stringify({holder: `${hostname()}:${pid}:ab12cd34`, host: hostname(), acquired_at: now, renewed_at: now, ttl_seconds: 900}));
}

async function cli(argv: string[], deps: CliDeps = {}): Promise<{out: string; errors: string; code: number}> {
  const lines: string[] = [];
  const errors: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.join(' ')));
  process.exitCode = 0;
  try {
    await main(argv, deps);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {out: lines.join('\n'), errors: errors.join('\n'), code: Number(process.exitCode)};
}

const orient = async (root: string) => {
  process.chdir(root);
  return JSON.parse((await cli(['orient', '--json'])).out) as {manager_step: string | null; supervisor: {pid: number} | null};
};

describe('supervise --detach', () => {
  test('journey: in a repository with no supervisor, orient names start_supervisor and supervise --detach leaves a supervisor holding the loop', async () => {
    const root = loop();
    expect((await orient(root)).manager_step).toBe('start_supervisor');
    const started = await cli(['supervise', '--repos', root, '--detach', '--json']);
    expect(started.errors).toBe('');
    const {pid} = JSON.parse(started.out) as {pid: number};
    spawned.push(pid);
    const after = await orient(root);
    expect(after.supervisor?.pid).toBe(pid);
    expect(after.manager_step).toBeNull();
    process.kill(pid, 'SIGTERM');
    for (let i = 0; i < 200 && existsSync(join(root, '.forger', 'tmp', 'supervisor-lease.json')); i++) await Bun.sleep(50);
    expect((await orient(root)).manager_step).toBe('start_supervisor');
  }, 60_000);

  test('supervise --detach starts the supervisor in its own session and prints its pid', async () => {
    const [a, b] = [loop(), loop()];
    const calls: Array<{argv: string[]; cwd: string}> = [];
    const {out, code} = await cli(['supervise', '--repos', `${a},${b}`, '--detach'], {
      spawnSession: (argv, cwd) => {
        calls.push({argv, cwd});
        for (const root of [a, b]) hold(root, process.pid);
        return process.pid;
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.argv.slice(1)).toEqual([resolve(import.meta.dir, '../../../../bin/work.ts'), 'supervise', '--repos', `${a},${b}`]);
    expect(calls[0]!.cwd).toBe(a);
    expect(out).toBe(`supervisor started in its own session, pid ${process.pid}, holding ${basename(a)}, ${basename(b)}`);
    expect(code).toBe(0);
  });

  test('supervise --detach refuses while a supervisor holds the loop and names it', async () => {
    const [free, held] = [loop(), loop()];
    hold(held, process.pid);
    let spawns = 0;
    const {errors, code} = await cli(['supervise', '--repos', `${free},${held}`, '--detach'], {spawnSession: () => ++spawns});
    expect(spawns).toBe(0);
    expect(errors).toContain(`a supervisor already holds ${basename(held)}, pid ${process.pid} on ${hostname()}`);
    expect(code).toBe(1);
  });

  test('a supervisor that never takes the loops is reported as not started, with where to look', async () => {
    const root = loop();
    let clock = Date.now();
    const {out, errors, code} = await cli(['supervise', '--repos', root, '--detach'], {spawnSession: () => 0, now: () => clock, sleep: async ms => void (clock += ms)});
    expect(out).toBe('');
    expect(errors).toContain(`does not hold ${basename(root)}`);
    expect(errors).toContain(join(root, '.forger'));
    expect(code).toBe(1);
  });

  test('--detach refuses without --repos, with --once, and for a repository it cannot read', async () => {
    const broken = loop();
    writeFileSync(join(broken, '.forger', 'workloop.config.json'), 'not json');
    let spawns = 0;
    const deps: CliDeps = {spawnSession: () => ++spawns};
    for (const argv of [['--detach'], ['--detach', '--once', '--repos', broken], ['--detach', '--repos', broken]]) {
      const {code, errors} = await cli(['supervise', ...argv], deps);
      expect([argv, code]).toEqual([argv, 1]);
      expect(errors).not.toBe('');
    }
    expect(spawns).toBe(0);
  });

  test('orient names no start_supervisor step while a supervisor holds the loop', async () => {
    const root = loop();
    hold(root, process.pid);
    expect((await orient(root)).manager_step).toBeNull();
    const text = await cli(['orient']);
    expect(text.out).not.toContain('start_supervisor');
  });
});
