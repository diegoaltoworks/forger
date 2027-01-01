import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync} from 'fs';
import {homedir, hostname, tmpdir} from 'os';
import {join} from 'path';

import {machineId} from '../../loop';
import type {CliDeps} from '../command';
import {main} from '../main';

const dirs: string[] = [];
const cwd = process.cwd();
afterEach(() => {
  process.chdir(cwd);
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  process.exitCode = 0;
});

function loop(config: Record<string, unknown> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-unit-')));
  dirs.push(root);
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], {cwd: root});
  Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], {cwd: root});
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {a: {status: 'not_started', priority: 'P0'}}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, ...config}));
  return root;
}

async function work(args: string[], deps: CliDeps = {}): Promise<{out: string; errors: string; code: number}> {
  const lines: string[] = [];
  const errors: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.join(' ')));
  process.exitCode = 0;
  try {
    await main(args, {platform: 'linux', ...deps});
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {out: lines.join('\n'), errors: errors.join('\n'), code: Number(process.exitCode)};
}

const tree = (root: string): string[] =>
  (readdirSync(root, {recursive: true}) as string[]).sort().map(f => {
    const stat = statSync(join(root, f));
    return `${f} ${stat.isFile() ? readFileSync(join(root, f), 'base64') : ''}`;
  });

describe('supervise --unit', () => {
  test('supervise --unit prints a service definition that restarts on failure and names an environment file', async () => {
    const a = loop();
    const b = loop();
    const {out, code} = await work(['supervise', '--unit', '--repos', `${a},${b}`], {env: {GH_TOKEN: 'ghp_secretvalue'}});
    expect(code).toBe(0);
    expect(out).toContain('Restart=on-failure');
    expect(out).toContain('EnvironmentFile=%h/.config/forger/supervisor.env');
    expect(out).toContain(`ExecStart=/bin/sh -c "exec bun \\"$$FORGER_PLUGIN_ROOT/bin/work.ts\\" supervise --repos '${a},${b}'"`);
    expect(out).toContain('KillMode=process');
    expect(out).not.toContain('ghp_secretvalue');
    const elsewhere = out.replaceAll(a, '').replaceAll(b, '');
    for (const path of [homedir(), join(import.meta.dir, '../../..'), process.execPath]) expect(elsewhere).not.toContain(path);
  });

  test('a launchd host gets an agent that restarts on failure', async () => {
    const a = loop();
    const {out} = await work(['supervise', '--unit', '--repos', a], {platform: 'darwin'});
    expect(out).toContain('<key>SuccessfulExit</key><false/>');
    expect(out).toContain('. "$HOME/.config/forger/supervisor.env"');
  });

  test('the docker sandbox gets a container command with a restart policy', async () => {
    const a = loop({sandbox: 'docker', sandbox_engine_image: 'engine:1'});
    const {out} = await work(['supervise', '--unit', '--repos', a, '--json']);
    const plan = JSON.parse(out) as {kind: string; text: string};
    expect(plan.kind).toBe('container');
    expect(plan.text).toContain('--restart unless-stopped');
    expect(plan.text).toContain('--env-file "$HOME/.config/forger/supervisor.env"');
  });

  test('a docker loop with no engine image, an unknown platform and a missing --repos are refused', async () => {
    const docker = await work(['supervise', '--unit', '--repos', loop({sandbox: 'docker'})]);
    expect([docker.code, docker.out]).toEqual([1, '']);
    const other = await work(['supervise', '--unit', '--repos', loop()], {platform: 'win32'});
    expect(other.errors).toContain('win32');
    expect((await work(['supervise', '--unit'])).errors).toContain('--repos');
  });

  test('supervise --unit writes no file', async () => {
    const a = loop();
    const before = tree(a);
    await work(['supervise', '--unit', '--repos', a]);
    expect(tree(a)).toEqual(before);
  });
});

describe('a held loop', () => {
  function hold(root: string, pid: number): void {
    mkdirSync(join(root, '.forger', 'tmp'), {recursive: true});
    const now = new Date().toISOString();
    writeFileSync(join(root, '.forger', 'tmp', 'supervisor-lease.json'), JSON.stringify({holder: `${hostname()}:${pid}:x`, host: hostname(), acquired_at: now, renewed_at: now, ttl_seconds: 600}));
  }

  test('status and orient say when a supervisor holds the loop', async () => {
    const root = loop();
    process.chdir(root);
    const read = async (command: string) => ({json: JSON.parse((await work([command, '--json'])).out) as {supervisor: unknown}, text: (await work([command])).out});

    for (const command of ['status', 'orient']) {
      const free = await read(command);
      expect(free.json.supervisor).toBeNull();
      expect(free.text).not.toContain('supervisor:');
    }
    hold(root, process.pid);
    for (const command of ['status', 'orient']) {
      const held = await read(command);
      expect(held.json.supervisor).toEqual({pid: process.pid, host: machineId()});
      expect(held.text).toContain(`supervisor: holds this loop, pid ${process.pid}`);
    }
    // A lease left by a dead process holds nothing.
    hold(root, 2 ** 22 + 1);
    expect((await read('orient')).json.supervisor).toBeNull();
  });
});
