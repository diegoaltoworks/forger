import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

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
  const run = async (args: string[], extra: Record<string, string> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const [log, error] = [console.log, console.error];
    console.log = (...a: unknown[]) => void out.push(a.join(' '));
    console.error = (...a: unknown[]) => void err.push(a.join(' '));
    try {
      await main(args, {env: {HOME: home, PATH: join(home, '.local', 'bin'), ...extra}, pluginRoot: join(engineDir, 'plugins', 'forger'), shell});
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
