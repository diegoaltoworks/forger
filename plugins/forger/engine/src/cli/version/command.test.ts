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

async function out(argv: string[], pluginRoot: string): Promise<string> {
  const lines: string[] = [];
  const spy = spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.join(' ')));
  try {
    await main(argv, {pluginRoot, run: () => ''});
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
    expect(probe.engine).toEqual({version: '0.5.0', folder: plugin, running_folder: null, packs_version: '0.4.0', packs_older: true});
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
