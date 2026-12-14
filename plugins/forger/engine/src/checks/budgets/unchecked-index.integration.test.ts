import {expect, test} from 'bun:test';
import {resolve} from 'path';

const ENGINE = resolve(import.meta.dir, '../../..');

test('no source file reads an index unchecked', () => {
  const run = Bun.spawnSync(['bunx', 'tsc', '--noEmit', '--noUncheckedIndexedAccess', '-p', '.'], {cwd: ENGINE});
  const errors = run.stdout
    .toString()
    .split('\n')
    .filter((line) => line.includes('error TS') && !line.includes('.test.ts('));
  expect(errors).toEqual([]);
}, 120_000);
