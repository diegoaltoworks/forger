import {afterEach, beforeEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join, resolve} from 'path';

import {chooseEngine, handOver, installVersion, namedEngine, versionPlugin} from './pinned';

const PLUGIN = realpathSync(resolve(import.meta.dir, '../../../..'));
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'pinned-')));
  dirs.push(d);
  return d;
}

/** A stand-in engine that says who it is and which folder it was told it runs from. */
function fakeEngine(plugin: string, version: string): void {
  mkdirSync(join(plugin, 'bin'), {recursive: true});
  mkdirSync(join(plugin, '.claude-plugin'), {recursive: true});
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({version}));
  writeFileSync(join(plugin, 'bin', 'work.ts'), `console.log(JSON.stringify({ran: '${version}', root: process.env.FORGER_PLUGIN_ROOT, args: process.argv.slice(2), held: process.env.FORGER_ENGINE_FIXED}));\n`);
}

function project(named?: string): string {
  const root = tmp();
  mkdirSync(join(root, '.forger'));
  Bun.spawnSync(['git', 'init', '-q', root]);
  if (named !== undefined) writeFileSync(join(root, '.forger', 'engine-version'), `${named}\n`);
  return root;
}

/** Runs the real entry point as a session the engine did not start. */
function forger(home: string, cwd: string, args: string[], script = join(PLUGIN, 'bin', 'work.ts'), extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = {...process.env, HOME: home};
  for (const k of ['FORGER_ROLE', 'FORGER_PLUGIN_ROOT', 'FORGER_ENGINE_FIXED']) delete env[k];
  const r = Bun.spawnSync([process.execPath, script, ...args], {cwd, env: {...env, ...extra}, stdout: 'pipe', stderr: 'pipe'});
  return {code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString()};
}

describe('a project runs the engine version it names', () => {
  test('two projects on one machine run two engine versions side by side', () => {
    const home = tmp();
    fakeEngine(versionPlugin(home, 'v1.0.0'), '1.0.0');
    fakeEngine(versionPlugin(home, 'v2.0.0'), '2.0.0');
    for (const [named, version] of [['v1.0.0', '1.0.0'], ['2.0.0', '2.0.0']] as const) {
      const r = forger(home, project(named), ['status', '--json']);
      expect(JSON.parse(r.out)).toEqual({ran: version, root: versionPlugin(home, `v${version}`), args: ['status', '--json']});
    }
  });

  test('what verify, merge and run start keeps their engine, whatever version a branch names', () => {
    const home = tmp();
    fakeEngine(versionPlugin(home, 'v1.0.0'), '1.0.0');
    for (const command of ['run', 'verify', 'merge']) expect((JSON.parse(forger(home, project('v1.0.0'), [command]).out) as {held?: string}).held).toBe('1');
    expect((JSON.parse(forger(home, project('v1.0.0'), ['status']).out) as {held?: string}).held).toBeUndefined();
  });

  test('a project that names no version uses the shared engine folder', () => {
    const home = tmp();
    mkdirSync(join(home, '.forger', 'engine', 'plugins'), {recursive: true});
    const shared = join(home, '.forger', 'engine', 'plugins', 'forger');
    symlinkSync(PLUGIN, shared);
    const r = forger(home, project(), ['version', '--json'], join(shared, 'bin', 'work.ts'));
    expect(r.code).toBe(0);
    expect((JSON.parse(r.out) as {folder: string}).folder).toBe(PLUGIN);
    const base = {command: 'status', env: {}, named: null, home, engineAt: (f: string) => f};
    expect(chooseEngine({...base, running: versionPlugin(home, 'v1.0.0')})).toEqual({kind: 'hand-over', folder: shared});
    expect(chooseEngine({...base, running: shared})).toEqual({kind: 'stay'});
  });

  test('a named version that is not installed stops and prints the install command', () => {
    const r = forger(tmp(), project('v9.9.9'), ['version']);
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toContain(`bun "${join(PLUGIN, 'bin', 'work.ts')}" install --engine v9.9.9`);
  });

  test('a version file that is no release tag is refused, so it cannot name a path', () => {
    const r = forger(tmp(), project('../engine'), ['version']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('must hold one release tag');
  });

  test('a worker, a copy in a container and the install command keep the engine that was started', () => {
    const home = tmp();
    const root = project('v9.9.9');
    const kept: Record<string, string>[] = [{FORGER_ROLE: 'worker'}, {FORGER_ENGINE_FIXED: '1'}];
    for (const env of kept) expect(forger(home, root, ['version'], undefined, env).code).toBe(0);
    expect(forger(home, root, ['link', '--dir', join(home, 'bin')]).code).toBe(0);
    expect(namedEngine(root)).toBe('v9.9.9');
  });

  test('installing a version leaves the folder of every other version unchanged', () => {
    const home = tmp();
    fakeEngine(versionPlugin(home, 'v1.0.0'), '1.0.0');
    const other = join(versionPlugin(home, 'v1.0.0'), 'bin', 'work.ts');
    const before = readFileSync(other, 'utf-8');
    const calls: string[][] = [];
    const sh = (argv: string[]) => {
      calls.push(argv);
      fakeEngine(join(argv.at(-1)!, 'plugins', 'forger'), '2.0.0');
      return {exitCode: 0, stdout: '', stderr: ''};
    };
    expect(installVersion(sh, home, 'url', '2.0.0')).toMatchObject({ok: true, action: 'installed'});
    expect(installVersion(sh, home, 'url', 'v2.0.0')).toMatchObject({ok: true, action: 'unchanged'});
    expect(calls.length).toBe(1);
    expect(readFileSync(other, 'utf-8')).toBe(before);
    expect(readdirSync(join(home, '.forger', 'engines')).sort()).toEqual(['v1.0.0', 'v2.0.0']);
  });

  test('a clone that fails or reads as another version installs nothing', () => {
    const home = tmp();
    expect(installVersion(() => ({exitCode: 1, stdout: '', stderr: ''}), home, 'url', 'v3.0.0').ok).toBe(false);
    const wrong = (argv: string[]) => {
      fakeEngine(join(argv.at(-1)!, 'plugins', 'forger'), '2.0.0');
      return {exitCode: 0, stdout: '', stderr: ''};
    };
    expect(installVersion(wrong, home, 'url', 'v3.0.0').ok).toBe(false);
    expect(readdirSync(join(home, '.forger', 'engines'))).toEqual([]);
  });
});

/** The handover in this process, with the environment a session the engine did not start would have. */
describe('the handover', () => {
  const NAMES = ['HOME', 'FORGER_ROLE', 'FORGER_PLUGIN_ROOT', 'FORGER_ENGINE_FIXED'];
  const saved = NAMES.map(k => [k, process.env[k]] as const);
  let exitCode: typeof process.exitCode;

  beforeEach(() => {
    exitCode = process.exitCode;
    for (const k of NAMES) delete process.env[k];
    process.env.HOME = tmp();
  });

  afterEach(() => {
    process.exitCode = exitCode ?? 0;
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test('loads the engine the project names and tells it which folder it runs from', async () => {
    const folder = versionPlugin(process.env.HOME!, 'v1.0.0');
    fakeEngine(folder, '1.0.0');
    writeFileSync(join(folder, 'bin', 'work.ts'), 'process.env.FORGER_ENGINE_FIXED = "loaded";\n');
    const root = project('v1.0.0');
    expect(await handOver(PLUGIN, ['status'], () => root)).toBe(true);
    expect(process.env.FORGER_ENGINE_FIXED).toBe('loaded');
    expect(process.env.FORGER_PLUGIN_ROOT).toBe(folder);
  });

  test('refuses a version that is not installed', async () => {
    const root = project('v9.9.9');
    const error = spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await handOver(PLUGIN, ['status'], () => root)).toBe(true);
      expect(error.mock.calls[0]?.[0]).toContain('install --engine v9.9.9');
      expect(process.exitCode).toBe(1);
    } finally {
      error.mockRestore();
    }
  });

  test('keeps this engine outside a project, and holds it for what run starts', async () => {
    const outside = () => {
      throw new Error('no repository');
    };
    expect(await handOver(PLUGIN, ['--json', 'run'], outside)).toBe(false);
    expect(process.env.FORGER_ENGINE_FIXED).toBe('1');
  });
});
