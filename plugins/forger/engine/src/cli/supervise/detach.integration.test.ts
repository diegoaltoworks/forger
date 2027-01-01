import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {hostname, tmpdir} from 'os';
import {basename, join, resolve} from 'path';

import {machineId} from '../../loop';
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

const canScope = process.platform === 'linux' && Bun.which('systemd-run') !== null && Bun.spawnSync(['systemd-run', '--user', '--scope', '--quiet', 'true']).exitCode === 0;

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

  test('supervise --detach spawns through systemd-run and holds the loop under the pid it printed', async () => {
    const root = loop();
    let argv: string[] = [];
    const {out, errors} = await cli(['supervise', '--repos', root, '--detach', '--json'], {
      platform: 'linux',
      service: command => ({exitCode: 0, stdout: command[0] === 'loginctl' ? 'Linger=yes\n' : '', stderr: ''}),
      spawnSession: given => {
        argv = given;
        hold(root, process.pid);
        return process.pid;
      },
    });
    expect(errors).toBe('');
    expect(argv.slice(0, 3)).toEqual(['systemd-run', '--user', '--scope']);
    expect(argv[5]).toMatch(/^--unit=forger-supervisor-[0-9a-f]+$/);
    expect(JSON.parse(out)).toEqual({pid: process.pid, repos: [basename(root)], mode: 'scope', unit: `${argv[5]!.slice('--unit='.length)}.scope`});
  });

  test.skipIf(!canScope)('a detached supervisor is alive after its caller\'s scope is stopped', async () => {
    const root = loop();
    const answer = join(root, '.forger', 'tmp', 'started.json');
    const name = `forger-test-caller-${process.pid}-${Date.now()}`;
    const work = resolve(import.meta.dir, '../../../../bin/work.ts');
    const script = '"$0" "$1" supervise --repos "$2" --detach --json > "$3"; exec sleep 120';
    const caller = Bun.spawn(['systemd-run', '--user', '--scope', '--collect', '--quiet', `--unit=${name}`, '--', 'sh', '-c', script, process.execPath, work, root, answer], {cwd: root, stdout: 'ignore', stderr: 'ignore'});
    try {
      let text = '';
      for (let i = 0; i < 1200 && !text.endsWith('\n'); i++) {
        await Bun.sleep(50);
        text = existsSync(answer) ? readFileSync(answer, 'utf-8') : '';
      }
      const {pid, mode} = JSON.parse(text) as {pid: number; mode: string};
      spawned.push(pid);
      expect(mode).toBe('scope');
      expect(Bun.spawnSync(['systemctl', '--user', 'stop', `${name}.scope`]).exitCode).toBe(0);
      await caller.exited;
      expect(() => process.kill(pid, 0)).not.toThrow();
      expect((await orient(root)).supervisor?.pid).toBe(pid);
    } finally {
      Bun.spawnSync(['systemctl', '--user', 'stop', `${name}.scope`]);
    }
  }, 90_000);

  test('supervise --detach starts the supervisor in its own session and prints its pid', async () => {
    const [a, b] = [loop(), loop()];
    const calls: Array<{argv: string[]; cwd: string}> = [];
    const {out, code} = await cli(['supervise', '--repos', `${a},${b}`, '--detach'], {
      platform: 'darwin',
      spawnSession: (argv, cwd) => {
        calls.push({argv, cwd});
        for (const root of [a, b]) hold(root, process.pid);
        return process.pid;
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.argv.slice(1)).toEqual([resolve(import.meta.dir, '../../../../bin/work.ts'), 'supervise', '--repos', `${a},${b}`]);
    expect(calls[0]!.cwd).toBe(a);
    expect(out).toBe(`supervisor started in its own session, pid ${process.pid}, holding ${basename(a)}, ${basename(b)} (no systemd scope: the host is not Linux)`);
    expect(code).toBe(0);
  });

  test('supervise --detach refuses while a supervisor holds the loop and names it', async () => {
    const [free, held] = [loop(), loop()];
    hold(held, process.pid);
    let spawns = 0;
    const {errors, code} = await cli(['supervise', '--repos', `${free},${held}`, '--detach'], {spawnSession: () => ++spawns, platform: 'darwin'});
    expect(spawns).toBe(0);
    expect(errors).toContain(`a supervisor already holds ${basename(held)}, pid ${process.pid} on ${machineId()}`);
    expect(code).toBe(1);
  });

  test('a supervisor that never takes the loops is reported as not started, with where to look', async () => {
    const root = loop();
    let clock = Date.now();
    const {out, errors, code} = await cli(['supervise', '--repos', root, '--detach'], {platform: 'darwin', spawnSession: () => 0, now: () => clock, sleep: async ms => void (clock += ms)});
    expect(out).toBe('');
    expect(errors).toContain(`does not hold ${basename(root)}`);
    expect(errors).toContain(join(root, '.forger'));
    expect(code).toBe(1);
  });

  test('--detach refuses without --repos, with --once, and for a repository it cannot read', async () => {
    const broken = loop();
    writeFileSync(join(broken, '.forger', 'workloop.config.json'), 'not json');
    let spawns = 0;
    const deps: CliDeps = {spawnSession: () => ++spawns, platform: 'darwin'};
    for (const argv of [['--detach'], ['--detach', '--once', '--repos', broken], ['--detach', '--repos', broken]]) {
      const {code, errors} = await cli(['supervise', ...argv], deps);
      expect([argv, code]).toEqual([argv, 1]);
      expect(errors).not.toBe('');
    }
    expect(spawns).toBe(0);
  });

  test('orient and status warn about a supervisor in the caller\'s scope', async () => {
    const root = loop();
    hold(root, process.pid);
    process.chdir(root);
    let readable = true;
    const deps: CliDeps = {service: argv => ({exitCode: readable || argv[1] === '/proc/self/cgroup' ? 0 : 1, stdout: argv[0] === 'cat' ? '0::/user.slice/agent-session.scope\n' : '', stderr: ''})};
    const oriented = async () => JSON.parse((await cli(['orient', '--json'], deps)).out) as {action: string; anomalies: string[]};
    const warned = await oriented();
    expect(warned.anomalies.join('\n')).toContain('agent-session.scope');
    expect((await cli(['orient'], deps)).out).toContain('! the supervisor shares the scope agent-session.scope');
    expect((await cli(['status'], deps)).out).toContain('! the supervisor shares the scope agent-session.scope');
    expect((JSON.parse((await cli(['status', '--json'], deps)).out) as {anomalies: string[]}).anomalies.join('\n')).toContain('agent-session.scope');

    readable = false;
    const unread = await oriented();
    expect(unread.anomalies.join('\n')).not.toContain('agent-session.scope');
    expect(unread.action).toBe(warned.action);
  });

  test('orient names no start_supervisor step while a supervisor holds the loop', async () => {
    const root = loop();
    hold(root, process.pid);
    expect((await orient(root)).manager_step).toBeNull();
    const text = await cli(['orient']);
    expect(text.out).not.toContain('start_supervisor');
  });
});
