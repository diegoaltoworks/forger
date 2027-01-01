/**
 * Takes a ticket's open pull request through `verify` and then `merge`, after
 * the worker that opened it has exited and before a later worker starts,
 * bringing a branch that is behind up to date first. The checks and writes sit
 * behind the injected ports, so this is the decision and the order of the steps only.
 */

import type {Decision} from '../verdict';
import {failingWhy, openPrMove, openPrNote, type FailingLog, type FoundPr, type SentBack} from './decide';
import type {BranchUpdate, HeadChecks} from './update';

export interface VerifyAnswer {
  decision: Decision;
  /** The criteria not met, each with its verdict. */
  open: string[];
  /** True when nothing but unfinished checks kept it from a pass. */
  pending?: boolean;
  /** What kept the engine from judging or publishing, which no change to the pull request would mend. */
  unavailable?: string;
}

export interface MergeAnswer {
  merged: boolean;
  reason: string | null;
  /** The refusal leaves the pull request to the owner. */
  held?: boolean;
  /** The checks did not finish within the wait, or the pull request could not be read. */
  pending?: boolean;
}

export interface OpenPrPorts {
  /** The ticket's open pull request; null when there is none or it cannot be read. */
  find(ticket: string): FoundPr | null;
  /** The accounts whose pull requests are the loop's own; none when the current one is unknown. */
  loopAccounts(): string[];
  /** Merges the base into the pull request's branch on the code host. */
  update(pr: number): BranchUpdate;
  /** Waits, within a limit, for the checks of the head that replaced `from`. */
  newHeadChecks(pr: number, from: string): Promise<HeadChecks>;
  /** Uncommitted changes in the engine's own source that outlast the wait: a verdict or a merge from them does not count. */
  engineChanges?(): Promise<string[]>;
  /** The engine's settled verdict for exactly this head; null when there is none, or when it waits on something that can still change. */
  recorded?(pr: number, head: string): Promise<VerifyAnswer | null>;
  /** `runLog` is the file the verifier's commands are also kept in, for the run's measures. */
  verify(pr: number, runLog?: string): Promise<VerifyAnswer>;
  merge(pr: number): Promise<MergeAnswer>;
}

/** Where the engine got with an open pull request. */
export type Finish =
  | {kind: 'none'}
  | {kind: 'merged'; pr: number}
  /** Verified, and the owner merges it. */
  | {kind: 'verified'; pr: number}
  /** Its checks are not finished: nothing is wrong, and a later iteration goes on. */
  | {kind: 'waiting'; pr: number; head: string | null; why: string}
  /** `from` is the head the engine's own update replaced. */
  | {kind: 'refused'; pr: number; head: string | null; from?: string | null; why: string; updated: boolean; logs: FailingLog[]; sentBack: boolean}
  | {kind: 'engine_changed'; paths: string[]};

export interface FinishOptions {
  ownerReviews: boolean;
  sentBack?: SentBack | null;
  /** Leave a pull request whose checks are still running to a later iteration. */
  leavePending?: boolean;
  onUpdated?: (pr: number) => void;
}

export async function finishPr(ticket: string, ports: OpenPrPorts, o: FinishOptions): Promise<Finish> {
  const found = ports.find(ticket);
  const move = openPrMove(found, o.ownerReviews, found === null ? [] : ports.loopAccounts(), o.sentBack ?? null);
  if (found === null || move.move === 'none') return {kind: 'none'};
  const {pr} = move;
  let head = found.head ?? null;
  const from = head;
  const updated = move.move === 'update';
  const refused = (why: string, more: {logs?: FailingLog[] | undefined; sentBack?: boolean} = {}): Finish => ({kind: 'refused', pr, head, from, why, updated, logs: more.logs ?? [], sentBack: more.sentBack === true});
  const waiting = (why: string): Finish => ({kind: 'waiting', pr, head, why});
  if (move.move === 'worker') return refused(move.why, {logs: move.logs, sentBack: move.sentBack === true});
  if (o.leavePending && found.checks === 'pending') return waiting('its checks are still running');
  const changed = (await ports.engineChanges?.()) ?? [];
  if (changed.length > 0) return {kind: 'engine_changed', paths: changed};
  if (updated) {
    const u = ports.update(pr);
    if (!u.updated) return {...refused(u.reason), updated: false} as Finish;
    o.onUpdated?.(pr);
    const after = await ports.newHeadChecks(pr, u.from);
    head = after.head ?? head;
    if (after.checks === 'failure') return refused(failingWhy(after.failing_checks));
    if (after.checks === 'pending') return waiting('the checks on the updated head did not finish in time');
  }
  let v: VerifyAnswer;
  try {
    v = (!updated && head !== null && (await ports.recorded?.(pr, head))) || (await ports.verify(pr));
  } catch (e) {
    return refused(`verify could not run: ${(e as Error).message}`);
  }
  if (v.pending) return waiting('its checks did not finish before verify ended');
  if (v.decision !== 'pass' && v.unavailable) return waiting(`verify could not run: ${v.unavailable}`);
  if (v.decision !== 'pass') return refused(`verify said ${v.decision}${v.open.length > 0 ? ` (${v.open.join('; ')})` : ''}`);
  if (o.ownerReviews) return {kind: 'verified', pr};
  const m = await ports.merge(pr);
  if (m.merged) return {kind: 'merged', pr};
  if (m.held) return {kind: 'verified', pr};
  if (m.pending) return waiting(m.reason ?? 'its checks did not finish before merge ended');
  if (v.unavailable) return waiting(`${v.unavailable}, and merge refused: ${m.reason ?? 'no reason given'}`);
  return refused(`merge refused: ${m.reason ?? 'no reason given'}`);
}

export type BeforeWorker =
  | {merged: true; pr: number}
  /** `finish` is set when the engine did anything with an open pull request; `note` when a worker is to start on it. */
  | {merged: false; note: string | null; detail: string | null; finish?: Exclude<Finish, {kind: 'none' | 'merged'}>};

/** Merged when the engine finished the pull request; otherwise the note the worker is started with, if any. */
export async function beforeWorker(ticket: string, ownerReviews: boolean, ports: OpenPrPorts, onUpdated: (pr: number) => void = () => {}, sentBack: SentBack | null = null): Promise<BeforeWorker> {
  const finish = await finishPr(ticket, ports, {ownerReviews, sentBack, onUpdated});
  if (finish.kind === 'none') return {merged: false, note: null, detail: null};
  if (finish.kind === 'merged') return {merged: true, pr: finish.pr};
  if (finish.kind !== 'refused') return {merged: false, note: null, detail: null, finish};
  return {
    merged: false,
    note: openPrNote(finish.pr, finish.why, finish.updated, ownerReviews, finish.logs),
    detail: `PR #${finish.pr} was open and not merged by the engine: ${finish.why}`,
    finish,
  };
}
