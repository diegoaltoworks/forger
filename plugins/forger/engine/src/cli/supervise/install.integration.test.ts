import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CliDeps} from '../command';
import {main} from '../main';

const dirs: string[] = [];
const cwd = process.cwd();
afterEach(() => {
  process.chdir(cwd);
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  process.exitCode = 0;
});

function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'forger-install-')));
  dirs.push(d);
  return d;
}

function loop(): string {
  const root = tmp();
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], {cwd: root});
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {a: {status: 'not_started', priority: 'P0'}}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}}));
  return root;
}

const TOKEN = 'ghp_secretvalue';

function host(linger: string) {
  const calls: string[] = [];
  const home = tmp();
  const deps: CliDeps = {
    platform: 'linux',
    home,
    env: {GH_TOKEN: TOKEN, PATH: '/usr/bin:/bin', GIT_SSH_COMMAND: 'ssh -i /k/id', USER: 'owner'},
    service: argv => {
      calls.push(argv.join(' '));
      return {exitCode: 0, stdout: argv[0] === 'loginctl' ? `Linger=${linger}\n` : '', stderr: ''};
    },
  };
  return {home, deps, calls};
}

async function work(args: string[], deps: CliDeps): Promise<{out: string; errors: string; code: number}> {
  const lines: string[] = [];
  const errors: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.join(' ')));
  process.exitCode = 0;
  try {
    await main(args, deps);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {out: lines.join('\n'), errors: errors.join('\n'), code: Number(process.exitCode)};
}

const unit = (home: string) => join(home, '.config/systemd/user/forger-supervisor.service');
const envFile = (home: string) => join(home, '.config/forger/supervisor.env');

describe('supervise --install', () => {
  test('supervise --install writes the unit and an owner-only environment file with the names it needs', async () => {
    const repo = loop();
    const {home, deps, calls} = host('yes');
    const {code, out} = await work(['supervise', '--install', '--repos', repo], deps);
    expect(code).toBe(0);
    expect(readFileSync(unit(home), 'utf8')).toContain('EnvironmentFile=%h/.config/forger/supervisor.env');
    expect(statSync(envFile(home)).mode & 0o777).toBe(0o600);
    const lines = readFileSync(envFile(home), 'utf8').trim().split('\n');
    expect(lines.map(l => l.split('=')[0])).toEqual(['FORGER_PLUGIN_ROOT', 'PATH', 'GH_TOKEN', 'GIT_SSH_COMMAND']);
    expect(lines).toContain("GIT_SSH_COMMAND='ssh -i /k/id'");
    expect(out).toContain('systemctl --user status forger-supervisor');
    expect(calls).toContain('systemctl --user daemon-reload');
    expect(calls).toContain('systemctl --user enable --now forger-supervisor');
  });

  test('supervise --install never prints a token value', async () => {
    const repo = loop();
    const {deps} = host('yes');
    const text = await work(['supervise', '--install', '--repos', repo], deps);
    const {home, deps: again} = host('no');
    const json = await work(['supervise', '--install', '--repos', repo, '--json'], again);
    for (const r of [text, json]) {
      expect(r.out + r.errors).not.toContain(TOKEN);
      expect(r.out).toContain('GH_TOKEN');
    }
    expect(readFileSync(envFile(home), 'utf8')).toContain(TOKEN);
  });

  test('supervise --install reports lingering and prints the command when it is off', async () => {
    const repo = loop();
    const on = await work(['supervise', '--install', '--repos', repo], host('yes').deps);
    expect(on.out).toContain('lingering is on');
    const off = host('no');
    const r = await work(['supervise', '--install', '--repos', repo], off.deps);
    expect(r.out).toContain('loginctl enable-linger owner');
    expect(off.calls.some(c => c.startsWith('loginctl enable-linger'))).toBe(false);
  });

  test('a unit that exists and differs is kept unless --force', async () => {
    const repo = loop();
    const {home, deps} = host('yes');
    mkdirSync(join(home, '.config/systemd/user'), {recursive: true});
    writeFileSync(unit(home), 'mine');
    const refused = await work(['supervise', '--install', '--repos', repo], deps);
    expect(refused.code).toBe(1);
    expect(readFileSync(unit(home), 'utf8')).toBe('mine');
    expect(existsSync(envFile(home))).toBe(false);
    expect((await work(['supervise', '--install', '--repos', repo, '--force'], deps)).code).toBe(0);
    expect((await work(['supervise', '--install', '--repos', repo], deps)).code).toBe(0);
  });

  test('an environment file that would sit inside a repository is refused', async () => {
    const repo = loop();
    const {deps} = host('yes');
    const r = await work(['supervise', '--install', '--repos', repo], {...deps, home: repo});
    expect(r.code).toBe(1);
    expect(existsSync(join(repo, '.config'))).toBe(false);
  });
});

describe('supervise --uninstall', () => {
  test('supervise --uninstall removes what install wrote', async () => {
    const repo = loop();
    const {home, deps, calls} = host('yes');
    await work(['supervise', '--install', '--repos', repo], deps);
    const r = await work(['supervise', '--uninstall', '--repos', repo], deps);
    expect(r.code).toBe(0);
    expect(existsSync(unit(home))).toBe(false);
    expect(existsSync(envFile(home))).toBe(false);
    expect(calls).toContain('systemctl --user disable --now forger-supervisor');
  });
});

describe('supervise --install and --uninstall on other hosts', () => {
  test('a container is not installed as a service', async () => {
    const root = loop();
    writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, sandbox: 'docker', sandbox_image: 'w:1', sandbox_engine_image: 'engine:1'}));
    const {deps, home} = host('yes');
    for (const flag of ['--install', '--uninstall']) {
      const {errors, code} = await work(['supervise', flag, '--repos', root], deps);
      expect(errors).toContain('a container is not installed as a service');
      expect(code).toBe(1);
    }
    expect(existsSync(join(home, '.config'))).toBe(false);
  });

  test('on macOS the agent is reloaded with launchctl, and a bootout of nothing is not a failure', async () => {
    const {deps, calls} = host('yes');
    const service = deps.service!;
    const mac: CliDeps = {...deps, platform: 'darwin', service: argv => (service(argv), {exitCode: argv[1] === 'bootout' ? 3 : 0, stdout: '', stderr: ''})};
    const {code} = await work(['supervise', '--install', '--repos', loop()], mac);
    expect(code).toBe(0);
    expect(calls.map(c => c.split(' ').slice(0, 2).join(' '))).toEqual(['launchctl bootout', 'launchctl bootstrap']);
  });
});
