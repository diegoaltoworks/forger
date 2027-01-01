/**
 * What the engine does with a picked ticket's open pull request before it
 * starts a worker. A worker's session costs time and money to learn that the
 * work is done, so a green pull request the loop opened is finished by the
 * engine through the steps `recover` runs. Pure.
 */

import {isLoopAccount} from '../../config';
import {checksConclusion, greenSince, verifyStatusPassed, type ChecksConclusion} from '../pr-checks';
import {ticketFromBranch} from '../run-facts';
import type {Decision} from '../verdict';

/** The picked ticket's open pull request, as the engine finds it. */
export interface FoundPr {
  number: number;
  /** The head commit; absent or null when it could not be read. */
  head?: string | null;
  /** Login of the account that opened it. */
  author: string;
  checks: ChecksConclusion;
  failing_checks: string[];
  /** The last lines of each failing check's log, for the checks whose log could be read. */
  failing_logs?: FailingLog[];
  /** The base branch has commits the pull request's branch lacks. */
  behind: boolean;
  /** The code host cannot merge the base into the branch by itself. */
  conflicting: boolean;
}

export interface FailingLog {
  name: string;
  tail: string[];
}

/** The last `lines` non-empty lines of a log, without the timestamp each line starts with. Pure. */
export function logTail(log: string, lines = 30): string[] {
  return log
    .split('\n')
    .map(l => l.replace(/^\S*\t\S*\t/, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').trimEnd())
    .filter(l => l.trim() !== '')
    .slice(-lines);
}

export type OpenPrMove =
  | {move: 'none'}
  | {move: 'finish'; pr: number}
  /** Verified and left for the owner to merge. */
  | {move: 'verify'; pr: number}
  | {move: 'update'; pr: number}
  | {move: 'worker'; pr: number; why: string; logs?: FailingLog[]; sentBack?: true};

/** What the owner said when returning a pull request, and the head they said it of. */
export interface SentBack {
  why: string;
  head?: string | undefined;
}

type OwnerEvent = {event: string; ticket: string | null; reason: string | null; head?: string | undefined};

/** The last event that says whether the ticket is with the owner or with the loop. */
function lastOwnerEvent(events: OwnerEvent[], ticket: string): OwnerEvent | undefined {
  const closing = ['sent_back', 'owner_review', 'merged', 'owner_merged'];
  return events.findLast(e => e.ticket === ticket && closing.includes(e.event));
}

/** The pull request the ticket was handed to the owner with, when no later send-back or merge has closed the hand-over; null otherwise. */
export function handedOverPr(events: OwnerEvent[], ticket: string): number | null {
  const last = lastOwnerEvent(events, ticket);
  const pr = last?.event === 'owner_review' ? /^PR #(\d+)$/.exec(last.reason ?? '') : null;
  return pr ? Number(pr[1]) : null;
}

/** The ticket's send-back that no later hand-over or merge has closed; null when there is none. */
export function sentBackOf(events: OwnerEvent[], ticket: string): SentBack | null {
  const last = lastOwnerEvent(events, ticket);
  if (last?.event !== 'sent_back') return null;
  return {why: (last.reason ?? '').replace(/^PR #\d+: /, ''), head: last.head};
}

/** A pass for the very head the owner returned would hand the pull request straight back unchanged. */
export function verdictSinceSendBack<T>(verdict: T | null, head: string | null | undefined, sentBack: SentBack | null): T | null {
  return sentBack && sentBack.head === head ? null : verdict;
}

/** The head is the one the owner returned, or one of the two cannot be read: it waits for a worker. */
export function waitsForWorker(sentBack: SentBack | null, head: string | null | undefined): sentBack is SentBack {
  return sentBack !== null && (!head || !sentBack.head || head === sentBack.head);
}

/**
 * `finish` for a pull request the loop opened whose checks did not fail;
 * pending checks are waited for by `merge` within its own limit. One that is
 * behind its base with no conflict is `update`d first. An owner's ticket is
 * only verified, and a pull request from another account is left alone. The
 * head the owner sent back goes to a worker, whatever was approved: the engine
 * never finishes what the owner returned unchanged.
 */
export function openPrMove(found: FoundPr | null, ownerReviews: boolean, accounts: string[], sentBack: SentBack | null = null): OpenPrMove {
  if (found === null) return {move: 'none'};
  if (waitsForWorker(sentBack, found.head)) {
    return {move: 'worker', pr: found.number, why: `the owner sent it back: ${sentBack.why}`, sentBack: true};
  }
  if (!isLoopAccount(found.author, accounts)) return {move: 'none'};
  if (found.conflicting) return {move: 'worker', pr: found.number, why: 'it conflicts with the base branch'};
  if (found.checks === 'failure') {
    return {move: 'worker', pr: found.number, why: failingWhy(found.failing_checks), logs: found.failing_logs ?? []};
  }
  if (ownerReviews) return {move: 'verify', pr: found.number};
  return {move: found.behind ? 'update' : 'finish', pr: found.number};
}

export function failingWhy(failing: string[]): string {
  return `failing checks: ${failing.join(', ') || 'unnamed'}`;
}

/** The prompt section that tells the worker the pull request exists and what refused it. */
export function openPrNote(pr: number, why: string, updated = false, ownerMerges = false, logs: FailingLog[] = []): string {
  return [
    '## An open pull request',
    `PR #${pr} for this ticket is already open; the engine did not merge it: ${why}.`,
    `Work on its branch (fetch it first): fix what refused it, run the gates and push. Then stop there: the engine verifies PR #${pr} after the run${ownerMerges ? ' and the owner merges it' : ' and merges it'}. Do not open a second pull request.`,
    ...(logs.length > 0
      ? [
          'Rebase on the base branch and fix the failing check before anything else. The end of each failing check\'s log:',
          ...logs.flatMap(l => [`### ${l.name}`, '```', ...l.tail, '```']),
        ]
      : []),
    ...(updated ? ['The engine merged the base branch into the pull request\'s branch on the remote: fetch that branch and build on its new head.'] : []),
  ].join('\n');
}

/** An open pull request as `gh pr list` reports it. */
export interface ListedPr {
  number: number;
  headRefName: string;
  headRefOid: string;
  author?: {login?: string} | null;
  labels?: Array<{name: string}>;
  statusCheckRollup?: unknown;
}

/** An open ticket pull request whose checks are all green and that nothing has merged. */
export interface GreenPr {
  pr: number;
  ticket: string;
  head: string;
  /** Seconds since the last check finished; null when the checks carry no time. */
  green_for_seconds: number | null;
  /** The decision recorded for this head; null when there is none. */
  verdict: Decision | null;
  /** The ticket's pull request waits for the owner, so nothing merges it but the owner. */
  owner_review: boolean;
  /** The owner sent this head back, so a worker takes it before anything verifies or merges it. */
  sent_back?: true;
}

/**
 * The open pull requests of tickets with green checks, oldest number first.
 * A pull request from another account, a branch that names no ticket and a
 * pull request with failing, pending or no checks are not listed.
 */
export function greenPrs(prs: ListedPr[], now: number, accounts: string[], ownerReviewLabel: string, verdictOf: (pr: number, head: string, statusPassed: boolean) => Decision | null, requiredChecks: readonly string[] = [], returned: (ticket: string, head: string) => boolean = () => false): GreenPr[] {
  return [...prs]
    .sort((a, b) => a.number - b.number)
    .flatMap((p): GreenPr[] => {
      const ticket = p.headRefName.startsWith('feat/') ? ticketFromBranch(p.headRefName) : null;
      if (ticket === null || !isLoopAccount(p.author?.login ?? '', accounts)) return [];
      if (checksConclusion(p.statusCheckRollup, true, requiredChecks) !== 'success') return [];
      const since = greenSince(p.statusCheckRollup);
      return [{
        pr: p.number,
        ticket,
        head: p.headRefOid,
        green_for_seconds: since === null ? null : Math.max(0, Math.round((now - since) / 1000)),
        verdict: verdictOf(p.number, p.headRefOid, verifyStatusPassed(p.statusCheckRollup)),
        owner_review: (p.labels ?? []).some(l => l.name === ownerReviewLabel),
        ...(returned(ticket, p.headRefOid) ? {sent_back: true as const} : {}),
      }];
    });
}

export function greenPrLine(g: GreenPr): string {
  const age = g.green_for_seconds === null ? 'for an unknown time' : `for ${Math.floor(g.green_for_seconds / 60)} min`;
  const verdict = g.verdict === null ? 'no verdict for its head' : `verdict ${g.verdict}`;
  return `PR #${g.pr} (${g.ticket}) is green ${age} and not merged: ${verdict}${g.owner_review ? '; waits for the owner' : ''}${g.sent_back ? '; sent back, waits for a worker' : ''}`;
}
