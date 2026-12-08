/**
 * What the engine does with a picked ticket's open pull request before it
 * starts a worker. A worker's session costs time and money to learn that the
 * work is done, so a green pull request the loop opened is finished by the
 * engine through the steps `recover` runs. Pure.
 */

import {isLoopAccount} from '../../config';
import type {ChecksConclusion} from '../pr-checks';

/** The picked ticket's open pull request, as the engine finds it. */
export interface FoundPr {
  number: number;
  /** Login of the account that opened it. */
  author: string;
  checks: ChecksConclusion;
  failing_checks: string[];
  /** The base branch has commits the pull request's branch lacks. */
  behind: boolean;
  /** The code host cannot merge the base into the branch by itself. */
  conflicting: boolean;
}

export type OpenPrMove =
  | {move: 'none'}
  | {move: 'finish'; pr: number}
  | {move: 'update'; pr: number}
  | {move: 'worker'; pr: number; why: string};

/**
 * `finish` for a pull request the loop opened whose checks did not fail;
 * pending checks are waited for by `merge` within its own limit. One that is
 * behind its base with no conflict is `update`d first. An owner's ticket and a
 * pull request from another account are left alone.
 */
export function openPrMove(found: FoundPr | null, ownerReviews: boolean, accounts: string[]): OpenPrMove {
  if (found === null || ownerReviews) return {move: 'none'};
  if (!isLoopAccount(found.author, accounts)) return {move: 'none'};
  if (found.conflicting) return {move: 'worker', pr: found.number, why: 'it conflicts with the base branch'};
  if (found.checks === 'failure') {
    return {move: 'worker', pr: found.number, why: failingWhy(found.failing_checks)};
  }
  return {move: found.behind ? 'update' : 'finish', pr: found.number};
}

export function failingWhy(failing: string[]): string {
  return `failing checks: ${failing.join(', ') || 'unnamed'}`;
}

/** The prompt section that tells the worker the pull request exists and what refused it. */
export function openPrNote(pr: number, why: string, updated = false): string {
  return [
    '## An open pull request',
    `PR #${pr} for this ticket is already open; the engine did not merge it: ${why}.`,
    `Work on its branch: fix what refused it, run the gates, push, then run \`verify\` and \`merge\` on PR #${pr}. Do not open a second pull request.`,
    ...(updated ? ['The engine merged the base branch into the pull request\'s branch on the remote: fetch that branch and build on its new head.'] : []),
  ].join('\n');
}
