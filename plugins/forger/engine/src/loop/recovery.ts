/**
 * Halts the engine can recover by itself. The table maps a halt's event kind
 * to the one action taken; a reason absent from it keeps the HALT and the
 * report quotes the recommended action. Pure: the checks and writes sit
 * behind the injected ports of `recover`.
 */

import {haltedTickets, isSetAsideHalt} from './aside/track';
import {namesCiNotStarted} from './ci-start/refused';
import type {Decision} from './verdict';
import type {EventKind, TerminalEvent} from './events';

export type RecoveryAction =
  | {action: 'verify_merged_head'}
  | {action: 'check_set_asides'}
  | {action: 'check_ticket_merged'}
  | {action: 'keep'; recommendation: string};

const KEEP: Record<string, string> = {
  merged_red: 'fix the base branch, or revert the red merge, then resume with --cause <issue>',
  halted: 'check for a pushed branch with no merged PR, finish or discard it, then resume with --cause <issue>',
  stalled: 'read the worker log for why nothing changed, then resume with --cause <issue>',
  timed_out: 'check whether the worker pushed a branch before it was killed, open its PR if so, then resume with --cause <issue>',
  too_many_failures: 'read the last failure, fix its cause, then resume with --cause <issue>',
  runner_gone: 'check the branch for unmerged work, then resume with --cause <issue>',
};

const CI_NOT_STARTED = 'act on the repository\'s Actions settings so GitHub starts the jobs, then resume with --cause <issue>';

const FALLBACK = 'look at the halt reason and the branch, then resume with --cause <issue> or --not-a-defect "<why>"';

/** The recovery for a halt of this kind; a set-aside halt is a `halted` told apart by its reason. */
export function recoveryFor(kind: string, reason: string | null = null): RecoveryAction {
  if (kind === 'halted' && isSetAsideHalt(reason ?? '')) {
    return namesCiNotStarted(reason ?? '') ? {action: 'keep', recommendation: CI_NOT_STARTED} : {action: 'check_set_asides'};
  }
  if (kind === 'halted' && nothingMergedTicket(reason) !== null) return {action: 'check_ticket_merged'};
  if (kind === 'unverified') return {action: 'verify_merged_head'};
  return {action: 'keep', recommendation: Object.hasOwn(KEEP, kind) ? (KEEP[kind] ?? FALLBACK) : FALLBACK};
}

/** The ticket a "reads completed but nothing merged" halt names; null for any other reason. */
function nothingMergedTicket(reason: string | null): string | null {
  return /^(?:Halted: )?"([^"]+)" reads completed in the backlog but nothing merged/.exec(reason ?? '')?.[1] ?? null;
}

/** The one action to recommend for a halt kind the engine cannot recover. */
export function recommendationFor(kind: string | null, reason: string | null = null): string {
  if (kind === null) return FALLBACK;
  const r = recoveryFor(kind, reason);
  if (r.action === 'check_ticket_merged') return 'run `recover`: it clears the halt when the tracker shows the ticket\'s pull request merged';
  if (r.action === 'check_set_asides') return 'fix what the tickets share, edit, split or close each one, then run `recover`';
  return r.action === 'keep' ? r.recommendation : 'run `recover`: the engine verifies the merged head and resumes on a pass';
}

const HALTING: readonly string[] = ['merged_red', 'unverified', 'halted', 'stalled', 'timed_out', 'too_many_failures', 'runner_gone'];
const ENDS_HALT: readonly string[] = ['halt_cleared', 'recovered'];

/** The halt still standing: the last halting event with no clear or recovery after it. */
export function standingHalt(events: TerminalEvent[]): TerminalEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e) continue;
    const k: EventKind = e.event;
    if (ENDS_HALT.includes(k)) return null;
    if (HALTING.includes(k)) return e;
  }
  return null;
}

/** The PR an unverified halt names, from its reason. */
export function mergedPrOf(reason: string | null): number | null {
  const m = /PR #(\d+)/.exec(reason ?? '');
  return m ? Number(m[1]) : null;
}

export interface RecoveryPorts {
  /** Verify the merged PR's head; resolves its decision and the unmet criteria. */
  verify(pr: number): Promise<{decision: Decision; open: string[]}>;
  /** File a ticket and return a handle for it (an issue URL). */
  fileTicket(title: string, body: string): string;
  /** End the halt and write the `recovered` event with this detail. */
  resume(detail: string): void;
  /** The text of each halt source that is set now. */
  haltTexts(): string[];
  /** The merged pull request the tracker shows for a ticket; null when none. */
  mergedPrOfTicket(ticket: string): number | null;
  /** Which of these tickets are still as they were when set aside. */
  unresolved(tickets: string[]): string[];
}

export interface RecoveryResult {
  recovered: boolean;
  kind: string;
  /** What happened, or what to do, in a sentence. */
  detail: string;
  ticket?: string | undefined;
}

export async function recover(halt: TerminalEvent | null, ports: RecoveryPorts): Promise<RecoveryResult> {
  if (halt === null) return {recovered: false, kind: 'none', detail: 'no halt is standing'};
  const kind = halt.event;
  const plan = recoveryFor(kind, halt.reason);
  if (plan.action === 'check_set_asides') return recoverSetAsides(kind, halt.reason ?? '', ports);
  if (plan.action === 'check_ticket_merged') return recoverNothingMerged(kind, halt.reason, ports);
  if (plan.action === 'keep') return {recovered: false, kind, detail: plan.recommendation};
  const pr = mergedPrOf(halt.reason);
  if (pr === null) return {recovered: false, kind, detail: 'the halt names no PR to verify; review what landed, then resume with --cause <issue>'};
  const v = await ports.verify(pr);
  if (v.decision === 'pass') {
    const detail = `PR #${pr} verified after the merge: pass`;
    ports.resume(detail);
    return {recovered: true, kind, detail};
  }
  const ticket = ports.fileTicket(
    `Revert or fix PR #${pr}: verified ${v.decision} after it merged`,
    `PR #${pr} merged with no passing verdict. The verifier now says ${v.decision}.\n\nOpen criteria:\n${v.open.map(o => `- ${o}`).join('\n') || '- none named'}\n`
  );
  return {recovered: false, kind, detail: `PR #${pr} verified ${v.decision}; the HALT stays and ${ticket} asks for the revert`, ticket};
}

function recoverSetAsides(kind: string, reason: string, ports: RecoveryPorts): RecoveryResult {
  const keep = (detail: string): RecoveryResult => ({recovered: false, kind, detail});
  const texts = ports.haltTexts();
  if (texts.length === 0 || !texts.every(isSetAsideHalt)) return keep('the standing halt was not written by the engine; it is the owner\'s to clear');
  const tickets = haltedTickets(reason);
  if (tickets.length === 0) return keep('the halt names no ticket; resume with --cause <issue>');
  const open = ports.unresolved(tickets);
  if (open.length > 0) return keep(`unchanged since set aside: ${open.join(', ')}; edit, split, relabel or close each, then run \`recover\` again`);
  const detail = `every ticket in the set-aside run has changed or merged: ${tickets.join(', ')}`;
  ports.resume(detail);
  return {recovered: true, kind, detail};
}

function recoverNothingMerged(kind: string, reason: string | null, ports: RecoveryPorts): RecoveryResult {
  const ticket = nothingMergedTicket(reason) ?? '';
  const pr = ports.mergedPrOfTicket(ticket);
  if (pr === null) return {recovered: false, kind, detail: `the tracker shows no merged pull request for ${ticket}; finish or discard its branch, then resume with --cause <issue>`};
  const detail = `PR #${pr} for ${ticket} is merged; the halt read the squash merge as no merge`;
  ports.resume(detail);
  return {recovered: true, kind, detail};
}
