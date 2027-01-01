import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {latestTag, realShell} from './install';
import {inspect} from './link';
import {readProjects} from './projects';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'launcher-files-'));
  dirs.push(d);
  return d;
}

describe('what install reads on a machine', () => {
  test('a link whose target is gone is not a forger launcher', () => {
    const dir = tmp();
    symlinkSync(join(dir, 'gone', 'forger'), join(dir, 'forger'));
    expect(inspect(join(dir, 'forger')).kind).not.toBe('launcher');
  });

  test('a list of repositories that cannot be read is empty', () => {
    const home = tmp();
    mkdirSync(join(home, '.forger'));
    writeFileSync(join(home, '.forger', 'projects.json'), 'not json');
    expect(readProjects(home)).toEqual([]);
  });

  test('a program that cannot start answers 127 with why', () => {
    const r = realShell([join(tmp(), 'no-such-program')]);
    expect(r.exitCode).toBe(127);
    expect(r.stderr).not.toBe('');
  });

  test('the same tag twice is one version', () => {
    expect(latestTag('a\trefs/tags/v1.0.0\nb\trefs/tags/v1.0.0')).toBe('v1.0.0');
  });
});
