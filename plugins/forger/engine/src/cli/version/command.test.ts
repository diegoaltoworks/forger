import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {isOlderVersion, mergeLock, parseLock, renderLock} from '../../packs';
import {main} from '../main';
import {versionArgs} from './command';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'forger-version-')));
  dirs.push(d);
  return d;
}

function pluginAt(version: string): string {
  const root = tmp();
  mkdirSync(join(root, '.claude-plugin'));
  writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({name: 'forger', version}));
  return root;
}

function project(): string {
  const root = tmp();
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}}));
  return root;
}

async function out(argv: string[], pluginRoot: string, env: Record<string, string | undefined> = {HOME: tmp()}): Promise<string> {
  const lines: string[] = [];
  const spy = spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.join(' ')));
  try {
    await main(argv, {pluginRoot, env, run: () => ''});
  } finally {
    spy.mockRestore();
  }
  return lines.join('\n');
}

describe('version', () => {
  test('forger version prints the engine version and its folder', async () => {
    const plugin = pluginAt('1.2.3');
    expect(await out(['version'], plugin)).toBe(`1.2.3\n${plugin}`);
    expect(JSON.parse(await out(['version', '--json'], plugin))).toEqual({version: '1.2.3', folder: plugin});
  });

  test('--version with no value prints the version and release --write --version still takes one', async () => {
    const plugin = pluginAt('1.2.3');
    expect(await out(['--version'], plugin)).toBe(`1.2.3\n${plugin}`);
    expect(await out(['-V', '--json'], plugin)).toBe(JSON.stringify({version: '1.2.3', folder: plugin}));
    expect(versionArgs(['release', '--write', '--version', '2.0.0'])).toEqual(['release', '--write', '--version', '2.0.0']);
    expect(versionArgs(['status'])).toEqual(['status']);
  });

  test('an engine with no readable manifest says unknown', async () => {
    expect((await out(['version'], tmp())).split('\n')[0]).toBe('unknown');
  });
});

describe('status and the engine', () => {
  test('status names the engine, the running engine\'s folder when it differs, and packs older than the engine', async () => {
    const plugin = pluginAt('0.5.0');
    const other = pluginAt('0.4.0');
    const root = project();
    process.chdir(root);
    writeFileSync(join(root, '.forger', 'forger.lock.json'), JSON.stringify({forger: '0.4.0', packs: []}));
    const probe = JSON.parse(await out(['status', '--json'], plugin));
    expect(probe.engine).toEqual({version: '0.5.0', folder: plugin, project_version: null, running_folder: null, packs_version: '0.4.0', packs_older: true, hook: null, plugin: null, warning: null});
    const text = await out(['status'], plugin);
    expect(text).toContain(`engine 0.5.0 at ${plugin}`);
    expect(text).toContain('packs installed from forger 0.4.0; run setup --upgrade');
    expect(text).not.toContain('running engine at');

    const lockFile = join(root, '.forger', 'runner.lock');
    writeFileSync(lockFile, String(process.pid));
    writeFileSync(`${lockFile}.engine`, JSON.stringify({pid: process.pid, folder: other}));
    const running = await out(['status'], plugin);
    expect(running).toContain(`running engine at ${other} (differs from the engine this command runs from)`);
  });
});

describe('the version the project names', () => {
  test('status and orient say which version runs and which version the project names', async () => {
    const plugin = pluginAt('0.5.0');
    const root = project();
    process.chdir(root);
    expect(await out(['status'], plugin)).toContain('the project names no engine version');
    writeFileSync(join(root, '.forger', 'engine-version'), '0.5.0\n');
    for (const command of ['status', 'orient']) {
      const text = await out([command], plugin);
      expect(text).toContain(`engine 0.5.0 at ${plugin}`);
      expect(text).toContain('the project names engine v0.5.0');
      expect(JSON.parse(await out([command, '--json'], plugin)).engine.project_version).toBe('v0.5.0');
    }
  });
});

describe('status warns when engines differ', () => {
  test('status warns when the hook\'s engine, the runner\'s engine or the harness plugin is another version', async () => {
    const here = pluginAt('0.5.0');
    const hook = pluginAt('0.4.0');
    const installed = pluginAt('0.3.0');
    const home = tmp();
    mkdirSync(join(home, '.claude', 'plugins'), {recursive: true});
    writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({plugins: {'forger@market': [{installPath: installed}]}}));
    const root = project();
    process.chdir(root);
    const env = {HOME: home, FORGER_PLUGIN_ROOT: hook};
    const facts = JSON.parse(await out(['status', '--json'], here, env)).engine;
    expect(facts.hook).toEqual({folder: hook, version: '0.4.0'});
    expect(facts.plugin).toEqual({folder: installed, version: '0.3.0'});
    expect(facts.warning).toBe('engines differ: hook 0.4.0, plugin 0.3.0, this command 0.5.0');
    const text = await out(['status'], here, env);
    expect(text).toContain(`hook engine 0.4.0 at ${hook}`);
    expect(text).toContain(`plugin 0.3.0 at ${installed}`);
    expect(text).toContain('! engines differ: hook 0.4.0, plugin 0.3.0, this command 0.5.0');

    const same = JSON.parse(await out(['status', '--json'], here, {HOME: tmp(), FORGER_PLUGIN_ROOT: here})).engine;
    expect(same.warning).toBeNull();
  });
});

describe('isOlderVersion', () => {
  test('compares major, minor and patch numerically', () => {
    expect(isOlderVersion('0.4.9', '0.5.0')).toBe(true);
    expect(isOlderVersion('0.10.0', '0.9.0')).toBe(false);
    expect(isOlderVersion('0.5.0', '0.5.0')).toBe(false);
    expect(isOlderVersion('x', '0.5.0')).toBe(false);
  });
});

describe('the pack lock records the forger version', () => {
  test('it survives a round trip and a merge, and a lock without it parses', () => {
    const lock = {forger: '0.5.0', packs: []};
    expect(parseLock(renderLock(lock))).toEqual(lock);
    expect(mergeLock(lock, [])).toEqual(lock);
    expect(parseLock('{"packs": []}')).toEqual({packs: []});
  });
});
