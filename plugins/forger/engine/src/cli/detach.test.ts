import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CliDeps} from './command';
import {realService} from './detach';
import {realShell} from './launcher/install';
import {main} from './main';
import type {CommandRunner} from '../ports';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(sandbox: string | null, extra: Record<string, unknown> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-detach-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {a: {status: 'not_started', priority: 'P0'}}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, ...(sandbox ? {sandbox} : {}), allow_unguarded: true, ...extra}));
  return root;
}

async function runCli(argv: string[], run: CommandRunner, spawnSession?: (argv: string[], cwd: string) => number, host: CliDeps = {platform: 'darwin'}): Promise<string> {
  const lines: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  try {
    await main(argv, {run, spawnSession, ...host});
  } finally {
    log.mockRestore();
    err.mockRestore();
  }
  return lines.join('\n');
}

function fakeDocker(docker: boolean, calls: string[]): CommandRunner {
  return cmd => {
    calls.push(cmd);
    if (cmd.startsWith('docker info')) {
      if (!docker) throw new Error('Cannot connect to the Docker daemon');
      return '27.0';
    }
    if (cmd.startsWith('git remote get-url origin')) return 'https://github.com/acme/widgets.git';
    if (cmd.startsWith('docker inspect')) throw new Error('No such container');
    if (cmd.startsWith('git rev-list')) return '0';
    return 'main';
  };
}

describe('run --detach', () => {
  test('run --detach starts the engine container with a restart policy and the repository\'s name', async () => {
    const root = project('docker', {sandbox_image: 'w:1', sandbox_engine_image: 'registry.example/engine:1'});
    process.chdir(root);
    const calls: string[] = [];
    await runCli(['run', '--continuous', '--detach'], fakeDocker(true, calls));
    const started = calls.find(c => c.startsWith("docker 'create'"));
    expect(started).toBeDefined();
    expect(started).toContain("'registry.example/engine:1'");
    expect(started).toContain("'FORGER_PLUGIN_ROOT=/opt/forger'");
    expect(calls.some(c => c.startsWith('docker cp ') && c.includes(':/opt/forger'))).toBe(true);
    expect(calls.some(c => c.startsWith("docker start 'forger-engine-github-com-acme-widgets'"))).toBe(true);
    expect(calls.some(c => c.startsWith('docker build'))).toBe(false);
    expect(started).toContain("'--restart' 'unless-stopped'");
    expect(started).toContain("'--name' 'forger-engine-github-com-acme-widgets'");
    expect(started).not.toContain('/home');
    const record = JSON.parse(readFileSync(join(root, '.forger', 'output', 'engine-start.json'), 'utf-8'));
    expect(record.mode).toBe('container');
    const status = await runCli(['status'], fakeDocker(true, []));
    expect(status).toContain('forger-engine-github-com-acme-widgets');
    const orient = JSON.parse(await runCli(['orient', '--json'], fakeDocker(true, [])));
    expect(orient.engine_start.mode).toBe('container');
  });

  test('run --detach without Docker starts the engine in a new session', async () => {
    const root = project('host');
    process.chdir(root);
    const calls: string[] = [];
    const spawned: string[][] = [];
    await runCli(['run', '--continuous', '--detach'], fakeDocker(false, calls), argv => (spawned.push(argv), 4242));
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.join(' ')).toContain('run --continuous');
    expect(calls.some(c => c.startsWith("docker 'create'"))).toBe(false);
    const status = JSON.parse(await runCli(['status', '--json'], fakeDocker(false, [])));
    expect(status.engine_start).toEqual({mode: 'session', pid: 4242});
  });

  test('run --detach spawns through systemd-run and status names the unit', async () => {
    process.chdir(project('host'));
    const spawned: string[][] = [];
    const host: CliDeps = {platform: 'linux', service: argv => ({exitCode: 0, stdout: argv[0] === 'loginctl' ? 'Linger=yes\n' : '', stderr: ''})};
    const started = await runCli(['run', '--continuous', '--detach'], fakeDocker(false, []), argv => (spawned.push(argv), 4243), host);
    const argv = spawned[0] ?? [];
    expect(argv.slice(0, 5)).toEqual(['systemd-run', '--user', '--scope', '--collect', '--quiet']);
    expect(argv[5]).toMatch(/^--unit=forger-engine-[0-9a-f]+$/);
    expect(argv[6]).toBe('--');
    expect(argv.slice(-2)).toEqual(['run', '--continuous']);
    const unit = `${argv[5]?.slice('--unit='.length)}.scope`;
    expect(started).toContain(`in its own systemd scope ${unit}, pid 4243`);
    expect(await runCli(['status'], fakeDocker(false, []))).toContain(unit);
    const status = JSON.parse(await runCli(['status', '--json'], fakeDocker(false, [])));
    expect(status.engine_start).toEqual({mode: 'scope', pid: 4243, unit});
  });

  test('run --detach with Docker reachable and no sandbox field starts a host session', async () => {
    process.chdir(project(null));
    const calls: string[] = [];
    const spawned: string[][] = [];
    await runCli(['run', '--continuous', '--detach'], fakeDocker(true, calls), argv => (spawned.push(argv), 77));
    expect(spawned).toHaveLength(1);
    expect(calls.some(c => c.startsWith("docker 'create'"))).toBe(false);
  });

  test('run --detach with the docker sandbox and no sandbox_engine_image refuses', async () => {
    process.chdir(project('docker', {sandbox_image: 'w:1'}));
    const calls: string[] = [];
    const out = await runCli(['run', '--continuous', '--detach'], fakeDocker(true, calls));
    expect(out).toContain('sandbox_engine_image');
    expect(process.exitCode).toBe(1);
    expect(calls.some(c => c.startsWith("docker 'create'"))).toBe(false);
  });

  test('an engine container that is already running is not replaced', async () => {
    process.chdir(project('docker', {sandbox_image: 'w:1', sandbox_engine_image: 'engine:1'}));
    const calls: string[] = [];
    const docker = fakeDocker(true, calls);
    const out = await runCli(['run', '--continuous', '--detach'], cmd => (cmd.startsWith('docker inspect') ? 'true\n' : docker(cmd)));
    expect(out).toContain('is already running');
    expect(process.exitCode).toBe(1);
    expect(calls.some(c => c.startsWith('docker rm'))).toBe(false);
  });

  test('a container step that fails removes the container and says which step', async () => {
    process.chdir(project('docker', {sandbox_image: 'w:1', sandbox_engine_image: 'engine:1'}));
    const calls: string[] = [];
    const docker = fakeDocker(true, calls);
    const out = await runCli(['run', '--continuous', '--detach'], cmd => {
      if (cmd.startsWith('docker start')) throw new Error('no space');
      return docker(cmd);
    });
    expect(out).toContain('Not starting: docker start failed');
    expect(process.exitCode).toBe(1);
    expect(calls.at(-1)).toStartWith('docker rm -f');
  });

  test('the docker sandbox without a reachable Docker API refuses to detach', async () => {
    process.chdir(project('docker', {sandbox_image: 'w:1'}));
    const out = await runCli(['run', '--continuous', '--detach'], fakeDocker(false, []));
    expect(out).toContain('Not starting');
    expect(process.exitCode).toBe(1);
  });
});

test('a host command that does not exist answers as a failure, so a probe for it reads as no scope', () => {
  expect(realService(['forger-no-such-program']).exitCode).toBe(127);
});

test('a process that ends with no exit code counts as failed', () => {
  const killed = ['sh', '-c', 'kill -9 $$'];
  expect(realService(killed).exitCode).toBe(1);
  expect(realShell(killed).exitCode).toBe(1);
});
