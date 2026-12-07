/**
 * Takes a picked ticket's open pull request through `verify` and then `merge`
 * before any worker starts. The checks and writes sit behind the injected
 * ports, so this is the decision and the order of the steps only.
 */

import type {Decision} from '../verdict';
import {openPrMove, openPrNote, type FoundPr} from './decide';

export interface OpenPrPorts {
  /** The ticket's open pull request; null when there is none or it cannot be read. */
  find(ticket: string): FoundPr | null;
  /** The accounts whose pull requests are the loop's own; none when the current one is unknown. */
  loopAccounts(): string[];
  verify(pr: number): Promise<{decision: Decision; open: string[]}>;
  merge(pr: number): Promise<{merged: boolean; reason: string | null}>;
}

export type BeforeWorker =
  | {merged: true; pr: number}
  | {merged: false; note: string | null; detail: string | null};

const NOTHING: BeforeWorker = {merged: false, note: null, detail: null};

function refused(pr: number, why: string): BeforeWorker {
  return {merged: false, note: openPrNote(pr, why), detail: `PR #${pr} was open and not merged by the engine: ${why}`};
}

/** Merged when the engine finished the pull request; otherwise the note the worker is started with, if any. */
export async function beforeWorker(ticket: string, ownerReviews: boolean, ports: OpenPrPorts): Promise<BeforeWorker> {
  const move = openPrMove(ports.find(ticket), ownerReviews, ownerReviews ? [] : ports.loopAccounts());
  if (move.move === 'none') return NOTHING;
  if (move.move === 'worker') return refused(move.pr, move.why);
  const v = await ports.verify(move.pr);
  if (v.decision !== 'pass') {
    const open = v.open.length > 0 ? ` (${v.open.join('; ')})` : '';
    return refused(move.pr, `verify said ${v.decision}${open}`);
  }
  const m = await ports.merge(move.pr);
  if (!m.merged) return refused(move.pr, `merge refused: ${m.reason ?? 'no reason given'}`);
  return {merged: true, pr: move.pr};
}
