/**
 * Files the drafted tickets of a merged structure review, read from the base
 * branch. A ticket is queued only once its blockers are linked, so a failure
 * part way leaves nothing the loop could pick out of order.
 */

import {draftsProblems, parseDrafts, type AcceptanceRule} from '../../checks';
import type {CapturingRunner, Tracker} from '../../ports';
import {issueNumber} from '../decline';
import type {TerminalEvent} from '../events';
import {filedNumber} from '../split';
import {filedBody, planDrafts, STRUCTURE_REVIEW_DOCUMENT} from './draft-plan';
import {openTickets} from './schedule';
import {STRUCTURE_REVIEW_LABEL} from './structure-review';

export interface FileDraftsDeps {
  tracker: Tracker;
  /** git calls in the main checkout. */
  run: CapturingRunner;
  base: string;
  intakeLabel: string;
  /** The rule a draft's criteria must pass. */
  acceptance: AcceptanceRule;
}

export interface FiledDrafts {
  filed: number[];
  reason: string;
}

function readOnBase(run: CapturingRunner, base: string): string {
  const quoted = `'${base.replace(/'/g, `'\\''`)}'`;
  run(`git fetch origin ${quoted}`);
  const shown = run(`git show 'origin/'${quoted}':${STRUCTURE_REVIEW_DOCUMENT}'`);
  if (shown.exitCode !== 0) throw new Error(`could not read ${STRUCTURE_REVIEW_DOCUMENT} on ${base}: ${shown.stderr.trim() || `exit ${shown.exitCode}`}`);
  return shown.stdout;
}

function block(tracker: Tracker, ticket: number, blocker: number): void {
  const blocked = tracker.links(ticket);
  const by = tracker.links(blocker);
  const r = blocked && by ? tracker.apply({kind: 'block', blocked: blocked.ref, blocker: by.ref}, {whole: true}) : null;
  if (r?.exitCode !== 0) throw new Error(`#${ticket} was filed and not queued: it could not be linked as blocked by #${blocker}${r ? `: ${r.stderr.trim()}` : ''}`);
}

function file(deps: FileDraftsDeps, review: number, filed: number[]): string {
  const doc = parseDrafts(readOnBase(deps.run, deps.base));
  const problems = draftsProblems(doc, deps.acceptance, openTickets(deps.tracker, doc.carried));
  if (problems.length > 0) return `filed nothing from #${review}: ${problems.join('; ')}`;
  const numbers = new Map<string, number>();
  for (const {draft, blockers} of planDrafts(doc.drafts)) {
    const waitsOn = blockers.map(t => numbers.get(t) as number);
    const body = filedBody(draft, review, waitsOn);
    const r = deps.tracker.apply({kind: 'file', title: draft.title, body, labels: [draft.priority as string]}, {whole: true});
    const number = r.exitCode === 0 ? filedNumber(r.stdout) : null;
    if (number === null) throw new Error(`could not file "${draft.title}": ${r.stderr.trim() || r.stdout.trim() || `exit ${r.exitCode}`}`);
    numbers.set(draft.title, number);
    filed.push(number);
    for (const blocker of waitsOn) block(deps.tracker, number, blocker);
    const queued = deps.tracker.apply({kind: 'labels', ticket: number, add: [deps.intakeLabel], remove: []}, {whole: true});
    if (queued.exitCode !== 0) throw new Error(`#${number} was filed and not queued: ${queued.stderr.trim()}`);
  }
  return filed.length > 0 ? `filed ${filed.map(n => `#${n}`).join(', ')} from #${review}` : `#${review} drafted no tickets`;
}

/** Null when the merged ticket is no structure review, or its drafts were already filed. */
export function fileStructureTickets(deps: FileDraftsDeps, ticket: string | null, events: TerminalEvent[]): FiledDrafts | null {
  const review = ticket === null ? null : issueNumber(ticket);
  if (review === null || deps.tracker.queue !== 'tracker') return null;
  if (events.some(e => e.event === 'structure_tickets_filed' && e.ticket === ticket)) return null;
  if (!deps.tracker.labels(review).includes(STRUCTURE_REVIEW_LABEL)) return null;
  const filed: number[] = [];
  try {
    return {filed, reason: file(deps, review, filed)};
  } catch (e) {
    return {filed, reason: `filing the drafts of #${review} stopped: ${(e as Error).message}`};
  }
}
