/** The checkout as the path rule sees it. Reads only. */

import {existsSync} from 'fs';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {quote} from '../../tracker';
import type {TreeFacts} from './problems';

export function repoTree(root: string, run: CommandRunner): TreeFacts {
  let tracked: string[] | null = null;
  const files = (): string[] => (tracked ??= run('git ls-files').split('\n').filter(f => f !== ''));
  const ignored = (path: string): boolean => {
    try {
      run(`git check-ignore -q -- ${quote(path)}`);
      return true;
    } catch {
      return false;
    }
  };
  return {
    // A tracked path may be written from a folder down (`loop/x.ts`), so the end of one counts.
    has: path => existsSync(join(root, path)) || files().some(f => `/${f}/`.includes(`/${path}/`)) || ignored(path),
    hasRoot: name => existsSync(join(root, name)),
  };
}
