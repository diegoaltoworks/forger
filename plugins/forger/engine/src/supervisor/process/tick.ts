/**
 * One tick of the supervisor for one loop: from the facts to the steps it
 * takes and the items it queues for the owner. Pure; no model decides
 * anything here, and the CLI runs the steps as engine commands.
 */

import {mergedPrOf, reasonSummary, recommendationFor, recoveryFor, type GreenPr, type TerminalEvent} from '../../loop';
import {approvalFor, type ApprovalAction, type Authority, type OrientAction} from '../supervisor';

export type ItemKind = 'halt' | 'timeout' | 'start_failed' | 'set_aside' | 'owner_review' | 'needs_info' | 'restart_limit' | 'green_pr' | 'remote_unreachable' | 'drafts_not_filed';

export interface QueuedItem {
  kind: ItemKind;
  ticket: string | null;
  text: string;
}

export type EngineStepName = 'start' | 'restart' | 'recover';

type PrStepName = 'verify' | 'merge';

export type Step = {step: EngineStepName} | {step: PrStepName; pr: number} | {step: 'queue'; item: QueuedItem};

interface HaltFacts {
  /** The standing halt event; null when no event names the halt. */
  event: TerminalEvent | null;
  reason: string;
  /** `recover` has already filed the revert ticket for this halt; running it again would file another. */
  revertFiled: boolean;
}

export interface TickFacts {
  plan: {action: OrientAction; reason: string; anomalies?: string[]};
  /** The lock names an engine that is gone. */
  engineDied: boolean;
  halt: HaltFacts | null;
  waiting: QueuedItem[];
  /** The open ticket pull requests with green checks; absent when none was read. */
  green?: GreenPr[];
  /** Tickets a worker is building now; their pull requests are the worker's to finish. */
  inFlight?: string[];
}

const ACTIONS: Record<EngineStepName, ApprovalAction> = {
  start: 'start_runner',
  restart: 'restart_dead_runner',
  recover: 'resume_after_known_recovery',
};

function haltItem(halt: HaltFacts, why: string): QueuedItem {
  return {
    kind: halt.event?.event === 'timed_out' ? 'timeout' : 'halt',
    ticket: halt.event?.ticket ?? null,
    text: `${reasonSummary(halt.reason)} - ${why}`,
  };
}

function recoveryKnown(halt: HaltFacts): boolean {
  if (halt.event === null || halt.revertFiled) return false;
  const plan = recoveryFor(halt.event.event, halt.event.reason);
  if (plan.action === 'keep') return false;
  return plan.action !== 'verify_merged_head' || mergedPrOf(halt.event.reason) !== null;
}

function engineStep(facts: TickFacts): EngineStepName | null {
  if (facts.halt) return recoveryKnown(facts.halt) ? 'recover' : null;
  if (facts.plan.action !== 'start') return null;
  return facts.engineDied ? 'restart' : 'start';
}

/**
 * `verify` for a green pull request with no verdict for its head, then `merge`.
 * An owner-review pull request and a head the owner sent back are never
 * touched, and a head a verdict blocked is left to the engine's rework.
 */
function greenPrSteps(facts: TickFacts, authority: (action: ApprovalAction) => Authority): Step[] {
  const ready = (facts.green ?? []).filter(g => !g.owner_review && !g.sent_back && !(facts.inFlight ?? []).includes(g.ticket) && (g.verdict === null || g.verdict === 'pass'));
  if (ready.length === 0) return [];
  const answer = authority('merge_green_ticket_pr');
  if (answer !== 'alone' && answer !== 'alone_and_report') return [];
  return ready.flatMap((g): Step[] => [...(g.verdict === null ? [{step: 'verify' as const, pr: g.pr}] : []), {step: 'merge', pr: g.pr}]);
}

export function planTick(facts: TickFacts, authority: (action: ApprovalAction) => Authority = a => approvalFor(a, 'supervisor')): Step[] {
  const steps: Step[] = [];
  const queue = (item: QueuedItem): number => steps.push({step: 'queue', item});
  const unreachable = facts.plan.anomalies?.find(a => a.startsWith('remote_unreachable:'));
  if (unreachable !== undefined) queue({kind: 'remote_unreachable', ticket: null, text: unreachable});
  const wanted = engineStep(facts);
  if (wanted !== null) {
    const answer = authority(ACTIONS[wanted]);
    if (answer === 'alone' || answer === 'alone_and_report') steps.push({step: wanted});
    else {
      const why = `the approval table answers ${answer} for ${ACTIONS[wanted]}`;
      queue(wanted === 'recover' && facts.halt ? haltItem(facts.halt, why) : {kind: 'start_failed', ticket: null, text: `no engine was started: ${why}`});
    }
  } else if (facts.halt) {
    const why = facts.halt.revertFiled
      ? 'the revert ticket is filed; deal with it, then resume with --cause <issue>'
      : recommendationFor(facts.halt.event?.event ?? null, facts.halt.event?.reason ?? null);
    queue(haltItem(facts.halt, why));
  }
  steps.push(...greenPrSteps(facts, authority));
  for (const item of facts.waiting) queue(item);
  return steps;
}

/** What a step that did not succeed leaves for the owner. */
export function failedStepItem(step: EngineStepName, detail: string, facts: TickFacts): QueuedItem {
  if (step === 'recover' && facts.halt) return haltItem(facts.halt, detail);
  return {kind: 'start_failed', ticket: null, text: `${step} failed: ${detail}`};
}

export interface ParkedIssue {
  number: number;
  title: string;
  labels: string[];
}

export interface ReviewPr {
  number: number;
  title: string;
  url: string;
  headRefName?: string;
}

/** `setAside` holds the reason the loop recorded for each issue it set aside, by issue number. */
export function waitingItems(issues: ParkedIssue[], prs: ReviewPr[], setAside: ReadonlyMap<number, string>): QueuedItem[] {
  const parked = [...issues]
    .sort((a, b) => a.number - b.number)
    .flatMap((i): QueuedItem[] => {
      const kind = i.labels.includes('needs-info') ? 'needs_info' : i.labels.includes('needs-human') ? 'set_aside' : null;
      if (kind === null) return [];
      const reason = kind === 'set_aside' ? setAside.get(i.number) : undefined;
      return [{kind, ticket: `issue-${i.number}`, text: reason === undefined ? i.title : `${i.title}: ${reasonSummary(reason)}`}];
    });
  const reviews = [...prs]
    .sort((a, b) => a.number - b.number)
    .map((p): QueuedItem => ({kind: 'owner_review', ticket: /^feat\/(.+)$/.exec(p.headRefName ?? '')?.[1] ?? null, text: `PR #${p.number} ${p.title}: ${p.url}`}));
  return [...parked, ...reviews];
}

/** For a loop whose backlog is a local file: no label parks a ticket there, so the run's own record names them. */
export function setAsideItems(entries: Array<{ticket: string; reason: string}>): QueuedItem[] {
  return entries.map(e => ({kind: 'set_aside', ticket: e.ticket, text: reasonSummary(e.reason)}));
}

/** The last review's drafts that did not all become tickets; the next review replaces them. */
export function unfiledDraftItems(events: TerminalEvent[]): QueuedItem[] {
  const last = events.findLast(e => e.event === 'structure_review_filed' || e.event === 'structure_tickets_filed');
  if (!last?.unfiled) return [];
  return [{kind: 'drafts_not_filed', ticket: last.ticket, text: `${reasonSummary(last.reason ?? '')} - file by hand what is left under "## Drafted tickets" of the review document`}];
}

interface DoneStep {
  step: EngineStepName | PrStepName;
  pr?: number;
  ok: boolean;
  detail: string;
}

export interface LoopTick {
  repo: string;
  done: DoneStep[];
  queued: QueuedItem[];
  /** Why the facts could not be read, in whole or in part; null when they were. */
  error: string | null;
}

export function tickSucceeded(loops: LoopTick[]): boolean {
  return loops.every(l => l.error === null && l.done.every(d => d.ok));
}

export function formatTick(loops: LoopTick[]): string {
  return loops
    .flatMap(l => [
      `[${l.repo}]`,
      ...(l.done.length ? l.done.map(d => `  did: ${d.step}${d.pr === undefined ? '' : ` #${d.pr}`}${d.ok ? '' : ' (failed)'} - ${d.detail}`) : ['  did: nothing']),
      ...(l.queued.length ? l.queued.map(q => `  queued: ${q.kind}${q.ticket ? ` ${q.ticket}` : ''} - ${q.text}`) : ['  queued: nothing']),
      ...(l.error === null ? [] : [`  could not be read: ${l.error}`]),
    ])
    .join('\n');
}
