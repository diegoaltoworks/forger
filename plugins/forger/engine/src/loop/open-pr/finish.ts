/**
 * Takes a picked ticket's open pull request through `verify` and then `merge`
 * before any worker starts, bringing a branch that is behind up to date first. The checks and writes sit behind the injected
 * ports, so this is the decision and the order of the steps only.
 */

import type {ChecksConclusion} from '../pr-checks';
import type {Decision} from '../verdict';
import {failingWhy, openPrMove, openPrNote, type FailingLog, type FoundPr, type SentBack} from './decide';
import type {BranchUpdate} from './update';

export interface OpenPrPorts {
  /** The ticket's open pull request; null when there is none or it cannot be read. */
  find(ticket: string): FoundPr | null;
  /** The accounts whose pull requests are the loop's own; none when the current one is unknown. */
  loopAccounts(): string[];
  /** Merges the base into the pull request's branch on the code host. */
  update(pr: number): BranchUpdate;
  /** Waits, within a limit, for the checks of the head that replaced `from`. */
  newHeadChecks(pr: number, from: string): Promise<{checks: ChecksConclusion; failing_checks: string[]}>;
  verify(pr: number): Promise<{decision: Decision; open: string[]}>;
  merge(pr: number): Promise<{merged: boolean; reason: string | null}>;
}

export type BeforeWorker =
  | {merged: true; pr: number}
  | {merged: false; note: string | null; detail: string | null};

const NOTHING: BeforeWorker = {merged: false, note: null, detail: null};

function refused(pr: number, why: string, updated = false, ownerMerges = false, logs: FailingLog[] = []): BeforeWorker {
  return {merged: false, note: openPrNote(pr, why, updated, ownerMerges, logs), detail: `PR #${pr} was open and not merged by the engine: ${why}`};
}

/** Merged when the engine finished the pull request; otherwise the note the worker is started with, if any. */
export async function beforeWorker(ticket: string, ownerReviews: boolean, ports: OpenPrPorts, onUpdated: (pr: number) => void = () => {}, sentBack: SentBack | null = null): Promise<BeforeWorker> {
  const move = openPrMove(ports.find(ticket), ownerReviews, ownerReviews ? [] : ports.loopAccounts(), sentBack);
  if (move.move === 'none') return NOTHING;
  if (move.move === 'worker') return refused(move.pr, move.why, false, ownerReviews, move.logs);
  const updated = move.move === 'update';
  if (updated) {
    const u = ports.update(move.pr);
    if (!u.updated) return refused(move.pr, u.reason);
    onUpdated(move.pr);
    const after = await ports.newHeadChecks(move.pr, u.from);
    if (after.checks === 'failure') return refused(move.pr, failingWhy(after.failing_checks), true);
    if (after.checks === 'pending') return refused(move.pr, 'the checks on the updated head did not finish in time', true);
  }
  const v = await ports.verify(move.pr);
  if (v.decision !== 'pass') {
    const open = v.open.length > 0 ? ` (${v.open.join('; ')})` : '';
    return refused(move.pr, `verify said ${v.decision}${open}`, updated);
  }
  const m = await ports.merge(move.pr);
  if (!m.merged) return refused(move.pr, `merge refused: ${m.reason ?? 'no reason given'}`, updated);
  return {merged: true, pr: move.pr};
}
