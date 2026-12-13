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

/** What the owner said when returning a pull request, and the head they said it of. */
export interface SentBack {
  why: string;
  head?: string | undefined;
}

/** The ticket's send-back that no later hand-over or merge has closed; null when there is none. */
export function sentBackOf(events: {event: string; ticket: string | null; reason: string | null; head?: string | undefined}[], ticket: string): SentBack | null {
  const closing = ['sent_back', 'owner_review', 'merged', 'owner_merged'];
  const last = events.findLast(e => e.ticket === ticket && closing.includes(e.event));
  if (last?.event !== 'sent_back') return null;
  return {why: (last.reason ?? '').replace(/^PR #\d+: /, ''), head: last.head};
}

/** A pass for the very head the owner returned would hand the pull request straight back unchanged. */
export function verdictSinceSendBack<T>(verdict: T | null, head: string | null | undefined, sentBack: SentBack | null): T | null {
  return sentBack && sentBack.head === head ? null : verdict;
}

/**
 * `finish` for a pull request the loop opened whose checks did not fail;
 * pending checks are waited for by `merge` within its own limit. One that is
 * behind its base with no conflict is `update`d first. An owner's ticket and a
 * pull request from another account are left alone. A pull request the owner
 * sent back goes to a worker, whatever was approved: the engine never finishes
 * what the owner returned.
 */
export function openPrMove(found: FoundPr | null, ownerReviews: boolean, accounts: string[], sentBack: SentBack | null = null): OpenPrMove {
  if (found === null) return {move: 'none'};
  if (sentBack) return {move: 'worker', pr: found.number, why: `the owner sent it back: ${sentBack.why}`};
  if (ownerReviews) return {move: 'none'};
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
export function openPrNote(pr: number, why: string, updated = false, ownerMerges = false): string {
  return [
    '## An open pull request',
    `PR #${pr} for this ticket is already open; the engine did not merge it: ${why}.`,
    ownerMerges
      ? `Work on its branch (fetch it first): act on that reason, run the gates, push, then run \`verify\` on PR #${pr}. Do not run \`merge\`: the owner merges it. Do not open a second pull request.`
      : `Work on its branch: fix what refused it, run the gates, push, then run \`verify\` and \`merge\` on PR #${pr}. Do not open a second pull request.`,
    ...(updated ? ['The engine merged the base branch into the pull request\'s branch on the remote: fetch that branch and build on its new head.'] : []),
  ].join('\n');
}
