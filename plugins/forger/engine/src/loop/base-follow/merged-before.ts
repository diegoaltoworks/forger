import type {CommandRunner} from '../../ports';
import {quote} from '../../tracker';

/**
 * Whether the PR's merge commit was already on the base branch at `startBase`,
 * the remote head when the run started. Asked of git rather than of clocks,
 * which two machines need not agree on. False when it cannot be told.
 */
export function mergedBeforeStart(run: CommandRunner, pr: number, startBase: string): boolean {
  if (startBase === '') return false;
  try {
    const commit = run(`gh pr view ${pr} --json mergeCommit --jq .mergeCommit.oid`).trim();
    return commit !== '' && run(`git merge-base --is-ancestor ${quote(commit)} ${quote(startBase)} && echo yes`).trim() === 'yes';
  } catch {
    return false;
  }
}
