import {expect, test} from 'bun:test';
import {existsSync} from 'fs';
import {join, resolve} from 'path';

const ENGINE = resolve(import.meta.dir, '../../..');

test('no file reads an index unchecked', () => {
  // A fresh copy of the repository, such as a verifier's, has no `bun` types to check against.
  if (!existsSync(join(ENGINE, 'node_modules/@types/bun'))) {
    const install = Bun.spawnSync(['bun', 'install', '--frozen-lockfile'], {cwd: ENGINE});
    expect(install.exitCode, install.stderr.toString()).toBe(0);
  }
  const run = Bun.spawnSync(['bunx', 'tsc', '--noEmit', '--noUncheckedIndexedAccess', '-p', '.'], {cwd: ENGINE});
  const errors = run.stdout
    .toString()
    .split('\n')
    .filter((line) => line.includes('error TS'));
  expect(errors).toEqual([]);
}, 120_000);
