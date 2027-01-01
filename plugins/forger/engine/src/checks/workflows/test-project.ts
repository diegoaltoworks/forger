/** The throwaway project the tests of `check ci` run over. */

import {afterEach} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join} from 'path';

import {runCiCheck} from './run';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, {recursive: true, force: true});
});

/** A project on disk; `base` is what the merge-base holds of the ci baseline. */
export function project(files: Record<string, string>, base = '') {
  const root = mkdtempSync(join(tmpdir(), 'ci-check-'));
  roots.push(root);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), {recursive: true});
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  const run = (command: string) => {
    if (command === 'git ls-files') return Object.keys(files).join('\n');
    if (command.startsWith('git show')) return base;
    if (command.startsWith('git merge-base')) return 'abc';
    return '';
  };
  return {root, run, write, check: () => runCiCheck(root, run)};
}
