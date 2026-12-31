import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {hostname, tmpdir} from 'os';
import {join} from 'path';

import type {CliDeps} from '../command';
import {main} from '../main';
import {installArgs, latestTag} from './install';
import {readProjects, recordProject} from './projects';

const dirs: string[] = [];
afterEach(() => {
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'install-')));
  dirs.push(d);
  return d;
}

function plugin(root: string, version: string): void {
  mkdirSync(join(root, '.claude-plugin'), {recursive: true});
  mkdirSync(join(root, 'bin'), {recursive: true});
  writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({version}));
  writeFileSync(join(root, 'bin', 'forger'), '');
  writeFileSync(join(root, 'bin', 'work.ts'), '');
}

/** A machine: a home, the release tags on the remote, and the plugin version the marketplace serves. */
function machine(tags = ['v0.4.0', 'v0.5.0', 'v0.5.0-rc1'], market = '0.5.0') {
  const home = tmp();
  const engineDir = join(home, '.forger', 'engine');
  const state = {tag: null as string | null, market, log: [] as string[], hook: undefined as undefined | ((line: string) => {exitCode: number; stdout: string; stderr: string} | undefined)};
  const writeEngine = (tag: string) => {
    mkdirSync(join(engineDir, '.git'), {recursive: true});
    plugin(join(engineDir, 'plugins', 'forger'), tag.slice(1));
    state.tag = tag;
  };
  const installPlugin = () => {
    const at = join(home, 'cache', state.market);
    plugin(at, state.market);
    mkdirSync(join(home, '.claude', 'plugins'), {recursive: true});
    writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({plugins: {'forger@forger': [{installPath: at}]}}));
  };
  const shell = (argv: string[]) => {
    const line = argv.join(' ');
    const ok = (stdout = '') => ({exitCode: 0, stdout, stderr: ''});
    const hooked = state.hook?.(line);
    if (hooked) return hooked;
    if (line.startsWith('git ls-remote')) return ok(tags.map(t => `abc\trefs/tags/${t}`).join('\n'));
    if (line.includes('describe --tags')) return state.tag ? ok(state.tag + '\n') : {exitCode: 128, stdout: '', stderr: ''};
    if (line.includes('rev-parse --short')) return ok('abc1234\n');
    if (line === 'claude --version') return ok('1.0');
    state.log.push(line);
    if (line.startsWith('git clone')) writeEngine(argv[argv.indexOf('--branch') + 1] as string);
    if (line.includes('checkout --detach')) writeEngine(argv.at(-1) as string);
    if (line === 'claude plugin install forger@forger' || line === 'claude plugin update forger@forger') installPlugin();
    return ok();
  };
  const run = async (args: string[], extra: Record<string, string> = {}, deps: CliDeps = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const [log, error] = [console.log, console.error];
    console.log = (...a: unknown[]) => void out.push(a.join(' '));
    console.error = (...a: unknown[]) => void err.push(a.join(' '));
    try {
      await main(args, {env: {HOME: home, PATH: join(home, '.local', 'bin'), ...extra}, pluginRoot: join(engineDir, 'plugins', 'forger'), shell, ...deps});
    } finally {
      console.log = log;
      console.error = error;
    }
    return {out: out.join('\n'), err: err.join('\n')};
  };
  return {home, engineDir, state, writeEngine, installPlugin, run};
}

function loop(repo: string, folder: string): void {
  mkdirSync(join(repo, '.forger'), {recursive: true});
  writeFileSync(join(repo, '.forger', 'runner.lock'), String(process.pid));
  writeFileSync(join(repo, '.forger', 'runner.lock.engine'), JSON.stringify({pid: process.pid, folder}));
}

describe('install', () => {
  test('install on an empty machine clones the engine, links the launcher and installs the plugin at the same version', async () => {
    const m = machine();
    const r = JSON.parse((await m.run(['install', '--json'])).out);
    expect(r.version).toBe('0.5.0');
    expect(m.state.log).toContain(`git clone --depth 1 --branch v0.5.0 https://github.com/diegoaltoworks/forger ${m.engineDir}`);
    expect(readlinkSync(join(m.home, '.local', 'bin', 'forger'))).toBe(join(m.engineDir, 'plugins', 'forger', 'bin', 'forger'));
    expect(m.state.log).toContain('claude plugin install forger@forger');
    const rows = Object.fromEntries(r.parts.map((p: {part: string}) => [p.part, p]));
    expect(rows.engine).toMatchObject({before: 'none', after: '0.5.0'});
    expect(rows.plugin).toMatchObject({before: 'none', after: '0.5.0'});
    expect(rows.FORGER_PLUGIN_ROOT.todo).toContain(`export FORGER_PLUGIN_ROOT="${join(m.engineDir, 'plugins', 'forger')}"`);
  });

  test('install over an older engine and plugin brings both to the new version', async () => {
    const m = machine();
    m.writeEngine('v0.4.0');
    m.state.market = '0.4.0';
    m.installPlugin();
    m.state.market = '0.5.0';
    const r = JSON.parse((await m.run(['install', '--json'])).out);
    const rows = Object.fromEntries(r.parts.map((p: {part: string}) => [p.part, p]));
    expect(rows.engine).toMatchObject({before: '0.4.0', after: '0.5.0'});
    expect(rows.plugin).toMatchObject({before: '0.4.0', after: '0.5.0'});
    expect(m.state.log).toContain('git -C ' + m.engineDir + ' checkout --detach v0.5.0');
    expect(m.state.log).toContain('claude plugin update forger@forger');
  });

  test('install --version names the tag instead of the latest', async () => {
    const m = machine();
    await m.run(['install', '--version', '0.4.0']);
    expect(m.state.tag).toBe('v0.4.0');
  });

  test("install refuses while a loop's engine runs from the engine folder, naming it", async () => {
    const m = machine();
    m.writeEngine('v0.4.0');
    const repo = tmp();
    loop(repo, join(m.engineDir, 'plugins', 'forger'));
    recordProject(m.home, repo);
    const r = await m.run(['install']);
    expect(process.exitCode).toBe(1);
    expect(r.err).toContain(repo);
    expect(r.err).toContain('halt --wait');
    expect(m.state.tag).toBe('v0.4.0');
    expect(m.state.log).toEqual([]);
  });

  test('install lists set-up repositories with packs behind and loops running another version', async () => {
    const m = machine();
    const behind = tmp();
    mkdirSync(join(behind, '.forger'), {recursive: true});
    writeFileSync(join(behind, '.forger', 'forger.lock.json'), JSON.stringify({forger: '0.4.0', packs: []}));
    const running = tmp();
    const old = join(tmp(), 'old');
    plugin(old, '0.4.0');
    loop(running, old);
    recordProject(m.home, behind);
    recordProject(m.home, running);
    const r = JSON.parse((await m.run(['install', '--json'])).out);
    const row = (prefix: string) => r.parts.find((p: {part: string}) => p.part === `${prefix} ${prefix === 'repo' ? behind : running}`);
    expect(row('repo')).toMatchObject({before: '0.4.0', after: '0.4.0'});
    expect(row('repo').todo).toContain('/forger:update');
    expect(row('loop')).toMatchObject({before: '0.4.0'});
    expect(row('loop').todo).toContain('halt pause --wait');
    expect(m.state.log.some(l => l.includes('switch'))).toBe(false);
  });

  test('install run twice changes nothing the second time', async () => {
    const m = machine();
    await m.run(['install']);
    m.state.log.length = 0;
    const second = await m.run(['install']);
    expect(m.state.log).toEqual([]);
    expect(second.out).toContain('0.5.0');
  });

  test('install --repos upgrades a repository that is behind on a branch and lands it by pull request, and leaves one with a live engine', async () => {
    const m = machine();
    const behind = tmp();
    mkdirSync(join(behind, '.forger'), {recursive: true});
    writeFileSync(join(behind, '.forger', 'forger.lock.json'), JSON.stringify({forger: '0.4.0', packs: []}));
    const busy = tmp();
    mkdirSync(join(busy, '.forger'), {recursive: true});
    writeFileSync(join(busy, '.forger', 'forger.lock.json'), JSON.stringify({forger: '0.4.0', packs: []}));
    const elsewhere = join(tmp(), 'dev');
    plugin(elsewhere, '0.5.0');
    loop(busy, elsewhere);
    recordProject(m.home, behind);
    recordProject(m.home, busy);
    const seen: string[] = [];
    m.state.hook = line => {
      if (line.includes('gh pr create')) return {exitCode: 0, stdout: 'https://github.com/o/r/pull/7\n', stderr: ''};
      if (line.includes('status --porcelain')) return {exitCode: 0, stdout: seen.some(l => l.includes('setup --upgrade')) ? ' M .forger/x\n' : '', stderr: ''};
      if (line.includes('rev-parse --abbrev-ref')) return {exitCode: 0, stdout: 'main\n', stderr: ''};
      if (/setup --upgrade|git -C \S+ (switch|commit|push|add)|work\.ts (check|verify|merge)/.test(line)) seen.push(line);
      if (line.includes('setup --upgrade')) return {exitCode: 0, stdout: '{"review":[]}', stderr: ''};
      return undefined;
    };
    const out = (await m.run(['install', '--repos', '--json'])).out;
    const r = JSON.parse(out);
    expect(seen.some(l => l.includes('switch -c chore/forger-update'))).toBe(true);
    expect(seen.some(l => l.includes('merge --pr 7'))).toBe(true);
    expect(seen.every(l => !l.includes(busy))).toBe(true);
    expect(r.parts.find((p: {part: string}) => p.part === `repo ${busy}`).todo).toContain('engine is alive');
  });

  test('install enables a disabled plugin with the harness command', async () => {
    const m = machine();
    m.writeEngine('v0.5.0');
    m.installPlugin();
    writeFileSync(join(m.home, '.claude', 'settings.json'), JSON.stringify({enabledPlugins: {'forger@forger': false}}));
    await m.run(['install']);
    expect(m.state.log).toContain('claude plugin enable forger@forger');
    expect(readFileSync(join(m.home, '.claude', 'settings.json'), 'utf-8')).toContain('false');
  });

  test('install reports the engine-location variable when it is set to this engine', async () => {
    const m = machine();
    m.writeEngine('v0.5.0');
    const r = JSON.parse((await m.run(['install', '--json'], {FORGER_PLUGIN_ROOT: join(m.engineDir, 'plugins', 'forger')})).out);
    expect(r.parts.find((p: {part: string}) => p.part === 'FORGER_PLUGIN_ROOT').todo).toBe('');
  });
});

/** A set-up loop on the local tracker, recorded on this machine. */
function setUp(home: string): string {
  const repo = tmp();
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], {cwd: repo});
  mkdirSync(join(repo, '.forger', 'tmp'), {recursive: true});
  writeFileSync(join(repo, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(repo, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl'}}));
  recordProject(home, repo);
  return repo;
}

const procs: ReturnType<typeof Bun.spawn>[] = [];
afterEach(() => {
  for (const p of procs.splice(0)) p.kill('SIGKILL');
});

/** A process standing in for an engine or a supervisor. */
function live() {
  const p = Bun.spawn(['sleep', '60']);
  procs.push(p);
  return p;
}

function engineIn(repo: string, folder: string) {
  const p = live();
  writeFileSync(join(repo, '.forger', 'runner.lock'), String(p.pid));
  writeFileSync(join(repo, '.forger', 'runner.lock.engine'), JSON.stringify({pid: p.pid, folder}));
  return p;
}

function supervisorIn(repos: string[]) {
  const p = live();
  const now = new Date().toISOString();
  for (const repo of repos) {
    writeFileSync(join(repo, '.forger', 'tmp', 'supervisor-lease.json'), JSON.stringify({holder: `${hostname()}:${p.pid}:ab12cd34`, host: hostname(), acquired_at: now, renewed_at: now, ttl_seconds: 900}));
  }
  return p;
}

const halted = (repo: string) => existsSync(join(repo, '.forger', 'HALT'));

/**
 * A machine on 0.4.0 where the update process is run in this one, the first time
 * the caller waits for it. A wait inside the update ends the engines it waits on.
 */
function updating() {
  const m = machine();
  m.writeEngine('v0.4.0');
  m.installPlugin();
  const record = join(m.home, '.forger', 'update.json');
  const world = {
    child: null as string[] | null,
    ran: false,
    spawned: 0,
    engines: [] as ReturnType<typeof live>[],
    ticketEnds: true,
    callerGone: false,
    services: [] as string[],
    servicePid: 0,
    /** Each thing done, in order, with whether each watched loop was halted then. */
    events: [] as string[],
    watched: [] as string[],
  };
  m.state.hook = line => {
    if (/checkout --detach|supervise --repos|run --continuous --detach/.test(line)) {
      world.events.push(`${line} [halted: ${world.watched.map(halted).join(',')}]`);
    }
    return undefined;
  };
  let clock = 0;
  let inChild = false;
  const deps = {
    platform: 'linux',
    now: () => clock,
    spawnSession: (argv: string[]) => {
      world.spawned++;
      world.child = argv.slice(argv.indexOf('install'));
      return process.pid;
    },
    service: (argv: string[]) => {
      const line = argv.join(' ');
      if (line.includes('MainPID')) return {exitCode: 0, stdout: `${world.servicePid}\n`, stderr: ''};
      if (line.startsWith('systemctl')) {
        world.services.push(line);
        if (line.includes(' stop ')) {
          process.kill(world.servicePid, 'SIGKILL');
          world.servicePid = 0;
        }
        return {exitCode: 0, stdout: '', stderr: ''};
      }
      return {exitCode: 1, stdout: '', stderr: ''};
    },
    sleep: async () => {
      if (!inChild && world.child && !world.ran) {
        if (world.callerGone) throw new Error('the session ended');
        await runChild();
        return;
      }
      clock += 60_000;
      if (world.ticketEnds) for (const p of world.engines.splice(0)) p.kill('SIGKILL');
      await Bun.sleep(20);
    },
  };
  const run = (args: string[]) => m.run(args, {}, deps);
  async function runChild() {
    world.ran = true;
    inChild = true;
    const code = process.exitCode;
    await run(world.child as string[]);
    process.exitCode = code;
    inChild = false;
  }
  const log = () => readFileSync(join(m.home, '.forger', 'update.log'), 'utf-8');
  const engineRoot = join(m.engineDir, 'plugins', 'forger');
  return {...m, world, run, runChild, log, record, engineRoot};
}

describe('install --restart', () => {
  test('install --restart pauses every loop on the engine folder, moves the engine, then starts the supervisors again', async () => {
    const u = updating();
    const [a, b, c] = [setUp(u.home), setUp(u.home), setUp(u.home)];
    u.world.watched = [a, b, c];
    u.world.engines = [engineIn(a, u.engineRoot), engineIn(b, u.engineRoot), engineIn(c, u.engineRoot)];
    const supervisor = supervisorIn([a, b]);
    const r = await u.run(['install', '--restart']);
    expect(r.err).toBe('');
    expect(r.out).toContain(`update running, pid ${process.pid}`);
    expect(r.out).toContain('update done');
    expect(await supervisor.exited).not.toBe(0);
    expect(u.state.tag).toBe('v0.5.0');
    const [moved, supervised, engine] = u.world.events;
    expect(moved).toContain('checkout --detach v0.5.0 [halted: true,true,true]');
    expect(supervised).toContain(`supervise --repos ${a},${b} --detach [halted: false,false,false]`);
    expect(engine).toContain('run --continuous --detach');
    expect(u.world.events).toHaveLength(3);
    expect(existsSync(u.record)).toBe(false);
  });

  test('install --restart leaves a halt that stood before it', async () => {
    const u = updating();
    const [a, b] = [setUp(u.home), setUp(u.home)];
    writeFileSync(join(a, '.forger', 'HALT'), 'the owner stopped it');
    u.world.watched = [a, b];
    u.world.engines = [engineIn(a, u.engineRoot), engineIn(b, u.engineRoot)];
    await u.run(['install', '--restart']);
    expect(u.world.events.filter(e => e.includes('run --continuous --detach'))).toHaveLength(1);
    expect(halted(a)).toBe(true);
    expect(readFileSync(join(a, '.forger', 'HALT'), 'utf-8')).toContain('the owner stopped it');
    expect(halted(b)).toBe(false);
  });

  test('install --restart starts again what it stopped when the engine cannot move', async () => {
    const u = updating();
    const a = setUp(u.home);
    u.world.watched = [a];
    u.world.engines = [engineIn(a, u.engineRoot)];
    supervisorIn([a]);
    const hook = u.state.hook;
    u.state.hook = line => (line.includes('fetch --depth') ? {exitCode: 1, stdout: '', stderr: 'offline'} : hook?.(line));
    const r = await u.run(['install', '--restart']);
    expect(process.exitCode).toBe(1);
    expect(r.out).toContain('update failed: install: Could not bring');
    expect(u.world.events.some(e => e.includes(`supervise --repos ${a} --detach`))).toBe(true);
    expect(halted(a)).toBe(false);
    expect(existsSync(u.record)).toBe(false);
  });

  test('install --restart starts again what it stopped when a pause times out', async () => {
    const u = updating();
    const a = setUp(u.home);
    u.world.watched = [a];
    u.world.engines = [engineIn(a, u.engineRoot)];
    u.world.ticketEnds = false;
    const r = await u.run(['install', '--restart', '--timeout', '1']);
    expect(process.exitCode).toBe(1);
    expect(r.out).toContain('update failed: pause:');
    expect(u.state.tag).toBe('v0.4.0');
    expect(halted(a)).toBe(false);
    expect(u.world.events).toEqual([]);
  });

  test('install --restart restarts an installed service through its service manager', async () => {
    const u = updating();
    const a = setUp(u.home);
    mkdirSync(join(u.home, '.config', 'systemd', 'user'), {recursive: true});
    writeFileSync(join(u.home, '.config', 'systemd', 'user', 'forger-supervisor.service'), '');
    u.world.servicePid = supervisorIn([a]).pid;
    await u.run(['install', '--restart']);
    expect(u.world.services).toEqual(['systemctl --user stop forger-supervisor', 'systemctl --user start forger-supervisor']);
    expect(u.world.events.some(e => e.includes('supervise --repos'))).toBe(false);
  });

  test('install --restart --dry-run names the loops and changes nothing', async () => {
    const u = updating();
    const a = setUp(u.home);
    u.world.engines = [engineIn(a, u.engineRoot)];
    supervisorIn([a]);
    const r = JSON.parse((await u.run(['install', '--restart', '--dry-run', '--json'])).out);
    expect(r).toMatchObject({version: '0.5.0', unchanged: false, behind: 'machine', loops: [a], unfinished: null});
    expect(r.steps.join('\n')).toContain(`pause the loop in ${a}`);
    expect(u.world.spawned).toBe(0);
    expect(u.state.log).toEqual([]);
    expect(halted(a)).toBe(false);
    expect(existsSync(u.record)).toBe(false);
    writeFileSync(u.record, JSON.stringify({version: '0.5.0', pid: 0x7ffffff0, done: [], pause: [a], loops: [a], supervisors: [{kind: 'detach', pid: 0x7ffffff0, repos: [a]}], engines: []}));
    expect((await u.run(['install', '--restart', '--dry-run'])).out).toContain('unfinished update to 0.5.0');
  });

  test('install --restart changes nothing when everything is at the version', async () => {
    const u = updating();
    u.writeEngine('v0.5.0');
    u.installPlugin();
    const a = setUp(u.home);
    u.world.engines = [engineIn(a, u.engineRoot)];
    const r = await u.run(['install', '--restart']);
    expect(r.out).toContain('nothing to do');
    expect(u.world.spawned).toBe(0);
    expect(u.state.log).toEqual([]);
    expect(halted(a)).toBe(false);
  });

  test('install --restart --dry-run says when only packs are behind', async () => {
    const u = updating();
    u.writeEngine('v0.5.0');
    u.installPlugin();
    const a = setUp(u.home);
    writeFileSync(join(a, '.forger', 'forger.lock.json'), JSON.stringify({forger: '0.4.0', packs: []}));
    expect(JSON.parse((await u.run(['install', '--restart', '--dry-run', '--json'])).out).behind).toBe('packs');
  });

  test('install --restart goes on when the process that asked for it is gone', async () => {
    const u = updating();
    const a = setUp(u.home);
    u.world.watched = [a];
    u.world.engines = [engineIn(a, u.engineRoot)];
    u.world.callerGone = true;
    await expect(u.run(['install', '--restart'])).rejects.toThrow('the session ended');
    expect(u.state.log).toEqual([]);
    await u.runChild();
    expect(u.state.tag).toBe('v0.5.0');
    expect(u.log()).toContain('update done');
    expect(halted(a)).toBe(false);
  });

  test('install --restart resumes an unfinished update and starts again what it left stopped', async () => {
    const u = updating();
    const a = setUp(u.home);
    u.world.watched = [a];
    writeFileSync(join(a, '.forger', 'HALT'), '');
    writeFileSync(join(a, '.forger', 'state.json'), JSON.stringify({status: 'halted', last_error: 'paused for a forger update', set_aside_tasks: [], in_flight: [], iteration: 0}));
    writeFileSync(u.record, JSON.stringify({version: '0.5.0', pid: 0x7ffffff0, done: ['stopped'], pause: [a], loops: [a], supervisors: [{kind: 'detach', pid: 0x7ffffff0, repos: [a]}], engines: []}));
    const r = await u.run(['install', '--restart']);
    expect(r.out).toContain('update done');
    expect(u.state.tag).toBe('v0.5.0');
    expect(u.world.events.some(e => e.includes(`supervise --repos ${a} --detach`))).toBe(true);
    expect(halted(a)).toBe(false);
    expect(existsSync(u.record)).toBe(false);
  });

  test('install --restart follows an update that is already running', async () => {
    const u = updating();
    writeFileSync(u.record, JSON.stringify({version: '0.5.0', pid: process.pid, done: [], pause: [], loops: [], supervisors: [], engines: []}));
    writeFileSync(join(u.home, '.forger', 'update.log'), 'install 0.5.0\nupdate done\n');
    const r = await u.run(['install', '--restart']);
    expect(r.out).toContain('install 0.5.0');
    expect(u.world.spawned).toBe(0);
    expect(u.state.log).toEqual([]);
  });
});

describe('install helpers', () => {
  test('the latest tag ignores prereleases and compares numbers, not text', () => {
    expect(latestTag('a\trefs/tags/v0.9.0\nb\trefs/tags/v0.10.0\nc\trefs/tags/v1.0.0-rc1')).toBe('v0.10.0');
    expect(latestTag('')).toBeNull();
  });

  test('a bare --repos after install means every repository, and other commands keep theirs', () => {
    expect(installArgs(['install', '--repos'])).toEqual(['install', '--repos=all']);
    expect(installArgs(['install', '--repos', '--json'])).toEqual(['install', '--repos=all', '--json']);
    expect(installArgs(['status', '--repos', 'a,b'])).toEqual(['status', '--repos', 'a,b']);
  });

  test('the list of repositories keeps each folder once', () => {
    const home = tmp();
    recordProject(home, '/a');
    recordProject(home, '/a');
    recordProject(home, '/b');
    expect(readProjects(home)).toEqual(['/a', '/b']);
    expect(readProjects(tmp())).toEqual([]);
  });
});
