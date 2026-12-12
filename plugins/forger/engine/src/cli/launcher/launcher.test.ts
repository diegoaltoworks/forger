import {afterEach, describe, expect, test} from 'bun:test';
import {chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join, resolve} from 'path';

import {main} from '../main';

const realLauncher = resolve(import.meta.dir, '../../../../bin/forger');
const dirs: string[] = [];
afterEach(() => {
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'launcher-')));
  dirs.push(d);
  return d;
}

/** A stand-in plugin whose entry point prints who it is and its arguments, then exits with the code in $EXIT. */
function fakePlugin(name: string): string {
  const root = join(tmp(), name);
  mkdirSync(join(root, 'bin'), {recursive: true});
  copyFileSync(realLauncher, join(root, 'bin', 'forger'));
  chmodSync(join(root, 'bin', 'forger'), 0o755);
  writeFileSync(join(root, 'bin', 'work.ts'), `console.log(JSON.stringify({root: ${JSON.stringify(root)}, args: process.argv.slice(2)}));\nprocess.exit(Number(process.env.EXIT ?? 0));\n`);
  return root;
}

function launch(path: string, args: string[], env: Record<string, string> = {}) {
  const base = {...process.env} as Record<string, string | undefined>;
  delete base.FORGER_PLUGIN_ROOT;
  return Bun.spawnSync([path, ...args], {env: {...base, ...env}, stdout: 'pipe', stderr: 'pipe'});
}

describe('the launcher', () => {
  test('the launcher runs the engine with its arguments and returns its exit code', () => {
    const root = fakePlugin('p');
    const ok = launch(join(root, 'bin', 'forger'), ['status', '--json']);
    expect(JSON.parse(ok.stdout.toString())).toEqual({root, args: ['status', '--json']});
    expect(ok.exitCode).toBe(0);
    expect(launch(join(root, 'bin', 'forger'), ['x'], {EXIT: '7'}).exitCode).toBe(7);
  });

  test('the launcher finds the engine when reached through a link', () => {
    const root = fakePlugin('p');
    const bin = tmp();
    symlinkSync(join(root, 'bin', 'forger'), join(bin, 'forger'));
    symlinkSync(join(bin, 'forger'), join(bin, 'again'));
    expect(JSON.parse(launch(join(bin, 'again'), ['a']).stdout.toString()).root).toBe(root);
  });

  test('the launcher runs the engine under FORGER_PLUGIN_ROOT when it is set', () => {
    const mine = fakePlugin('mine');
    const started = fakePlugin('started');
    expect(JSON.parse(launch(join(mine, 'bin', 'forger'), ['a'], {FORGER_PLUGIN_ROOT: started}).stdout.toString()).root).toBe(started);
  });

  test('the real launcher runs the engine', () => {
    const out = launch(realLauncher, ['--help']);
    expect(out.exitCode).toBe(0);
    expect(out.stdout.toString()).toContain('forger <command>');
  });
});

async function run(args: string[], path = ''): Promise<{out: string; err: string}> {
  const out: string[] = [];
  const err: string[] = [];
  const log = console.log;
  const error = console.error;
  console.log = (...a: unknown[]) => void out.push(a.join(' '));
  console.error = (...a: unknown[]) => void err.push(a.join(' '));
  try {
    await main(args, {env: {PATH: path}, pluginRoot: PLUGIN});
  } finally {
    console.log = log;
    console.error = error;
  }
  return {out: out.join('\n'), err: err.join('\n')};
}

const PLUGIN = fakePluginOnce();
function fakePluginOnce(): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'launcher-plugin-'))), 'p');
  mkdirSync(join(root, 'bin'), {recursive: true});
  copyFileSync(realLauncher, join(root, 'bin', 'forger'));
  writeFileSync(join(root, 'bin', 'work.ts'), '');
  return root;
}

describe('link and unlink', () => {
  test('link creates the link, and a second run changes nothing', async () => {
    const dir = join(tmp(), 'bin');
    const first = JSON.parse((await run(['link', '--dir', dir, '--json'])).out);
    expect(first.action).toBe('create');
    expect(readlinkSync(join(dir, 'forger'))).toBe(join(PLUGIN, 'bin', 'forger'));
    const second = await run(['link', '--dir', dir]);
    expect(second.out).toContain('unchanged');
    expect(JSON.parse((await run(['link', '--dir', dir, '--json'])).out).action).toBe('unchanged');
  });

  test('link refuses to replace a file that is not a forger launcher', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'forger'), 'mine');
    const r = await run(['link', '--dir', dir]);
    expect(process.exitCode).toBe(1);
    expect(r.err).toContain('not a link');
    expect(readFileSync(join(dir, 'forger'), 'utf-8')).toBe('mine');
    process.exitCode = 0;
    rmSync(join(dir, 'forger'));
    const elsewhere = tmp();
    writeFileSync(join(elsewhere, 'tool'), '');
    symlinkSync(join(elsewhere, 'tool'), join(dir, 'forger'));
    expect((await run(['link', '--dir', dir])).err).toContain('not a forger launcher');
    expect(process.exitCode).toBe(1);
    expect(readlinkSync(join(dir, 'forger'))).toBe(join(elsewhere, 'tool'));
  });

  test('link says when the folder is not on the path and prints the line to add', async () => {
    const dir = tmp();
    const off = await run(['link', '--dir', dir], '/usr/bin');
    expect(off.out).toContain('is not on PATH');
    expect(off.out).toContain(`export PATH="${dir}:$PATH"`);
    const on = JSON.parse((await run(['link', '--dir', dir, '--json'], `/usr/bin:${dir}`)).out);
    expect(on.on_path).toBe(true);
    expect(on.add_to_profile).toBeUndefined();
    const offJson = JSON.parse((await run(['link', '--dir', join(tmp(), 'x'), '--json'], '/usr/bin')).out);
    expect(offJson.on_path).toBe(false);
    expect(offJson.add_to_profile).toContain('export PATH=');
  });

  test('unlink removes a forger link and refuses any other file', async () => {
    const dir = tmp();
    await run(['link', '--dir', dir]);
    expect((await run(['unlink', '--dir', dir])).out).toContain('removed');
    expect((await run(['unlink', '--dir', dir])).out).toContain('nothing to remove');
    writeFileSync(join(dir, 'forger'), 'mine');
    const r = await run(['unlink', '--dir', dir]);
    expect(process.exitCode).toBe(1);
    expect(r.err).toContain('Will not remove');
    expect(readFileSync(join(dir, 'forger'), 'utf-8')).toBe('mine');
  });
});
