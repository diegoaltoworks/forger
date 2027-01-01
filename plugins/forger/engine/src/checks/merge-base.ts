/**
 * Where the branch left the base. A local base ref that lags the remote's would
 * count the base's own newer commits as this branch's, so of the two merge-bases
 * the later one is taken.
 */

import type {CommandRunner} from '../ports';
import {quote} from '../tracker';

export function mergeBase(run: CommandRunner, base: string): string {
  const found = [base, `origin/${base}`].map(ref => run(`git merge-base ${quote(ref)} HEAD`).trim()).filter(sha => sha !== '');
  const [first] = found;
  if (first === undefined) throw new Error(`Cannot find a merge-base with ${base}; fetch the base branch first`);
  if (new Set(found).size < 2) return first;
  return run(`git merge-base --independent ${found.join(' ')}`).split('\n')[0] || first;
}
