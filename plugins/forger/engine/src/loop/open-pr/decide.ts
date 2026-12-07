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
}

export type OpenPrMove =
  | {move: 'none'}
  | {move: 'finish'; pr: number}
  | {move: 'worker'; pr: number; why: string};

/**
 * `finish` for a pull request the loop opened whose checks did not fail;
 * pending checks are waited for by `merge` within its own limit. An owner's
 * ticket and a pull request from another account are left alone.
 */
export function openPrMove(found: FoundPr | null, ownerReviews: boolean, accounts: string[]): OpenPrMove {
  if (found === null || ownerReviews) return {move: 'none'};
  if (!isLoopAccount(found.author, accounts)) return {move: 'none'};
  if (found.checks === 'failure') {
    const names = found.failing_checks.join(', ') || 'unnamed';
    return {move: 'worker', pr: found.number, why: `failing checks: ${names}`};
  }
  return {move: 'finish', pr: found.number};
}

/** The prompt section that tells the worker the pull request exists and what refused it. */
export function openPrNote(pr: number, why: string): string {
  return [
    '## An open pull request',
    `PR #${pr} for this ticket is already open; the engine did not merge it: ${why}.`,
    `Work on its branch: fix what refused it, run the gates, push, then run \`verify\` and \`merge\` on PR #${pr}. Do not open a second pull request.`,
  ].join('\n');
}
