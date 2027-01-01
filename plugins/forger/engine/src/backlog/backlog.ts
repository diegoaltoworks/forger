/**
 * Backlog selection. These are the decisions that decide what the loop does
 * next - which ticket is workable, how much is left, what model/budget a ticket
 * gets - and they are all pure functions over the backlog's tickets plus the
 * config. Where the tickets come from is behind the Backlog interface; an
 * implementation only supplies a loader, so every rule here is unit-testable
 * without a filesystem or a tracker.
 */

import type {Tier, WorkloopConfig} from '../config';
import {footprintsShare, parseFootprint, type Footprint, type Schedulable} from './schedule';

export interface Ticket {
  status: string;
  priority?: string;
  /** Tracker issue number (GitHub) this ticket is published as. Set when the queue is in the tracker. */
  issue?: number | undefined;
  /** Ticket ids that must be `completed` before this one can start. */
  depends_on?: string[];
  /** If set and not config.repo, this loop tracks but does not work it. */
  repo?: string;
  /** Declared size; scales the budget via config.effort_multiplier. */
  effort?: string | undefined;
  /** The ticket text; its Knock-on section declares the footprint. */
  body?: string;
  /** Carries the `serial` label: runs alone (ADR 0011). */
  serial?: boolean;
  /** Open pull requests from other accounts that reference this ticket's issue; the ticket waits on the owner. */
  held_by_prs?: number[];
  /** The accounts that opened those pull requests. */
  held_by_accounts?: string[];
  [key: string]: unknown;
}

/** The tickets as loaded, keyed by ticket id. The file keeps the `features` key. */
export interface BacklogData {
  features: Record<string, Ticket | unknown>;
  /** Facts that look wrong in the tickets, such as a dependency only the text declares. */
  anomalies?: string[];
  [key: string]: unknown;
}

const PRIORITY_ORDER: Record<string, number> = {P0: 0, P1: 1, P2: 2, P3: 3};

/** A ticket belongs to this loop if it has no `repo` or matches config.repo. */
function isThisRepo(ticket: Ticket, config: WorkloopConfig): boolean {
  if (!ticket.repo) return true;
  if (!config.repo) return true;
  return ticket.repo === config.repo;
}

function tickets(data: BacklogData | null): Record<string, Ticket> {
  const raw = data?.features;
  if (!raw || typeof raw !== 'object') return {};
  return raw as Record<string, Ticket>;
}

function heldPrs(ticket: Ticket): number[] {
  return Array.isArray(ticket.held_by_prs) ? ticket.held_by_prs : [];
}

function isTicket(data: unknown): data is Ticket {
  return typeof data === 'object' && data !== null;
}

/**
 * Tickets this loop can actually start now: not started, in this repo, and with
 * every dependency completed - sorted by priority. The runner and the worker
 * command must agree on this, or stall detection counts tickets nobody can
 * start.
 */
export function workableTasks(
  data: BacklogData | null,
  config: WorkloopConfig,
  avoid: Footprint[] = [],
  skip: readonly string[] = []
): Array<{priority: number; label: string; name: string}> {
  const all = tickets(data);
  const isCompleted = (id: string): boolean => all[id]?.status === 'completed';

  const candidates: Array<{priority: number; label: string; name: string}> = [];
  for (const [name, ticket] of Object.entries(all)) {
    if (!isTicket(ticket)) continue;
    if (ticket.status !== 'not_started' || skip.includes(name)) continue;
    if (!isThisRepo(ticket, config)) continue;
    if (heldPrs(ticket).length > 0) continue;
    if (avoid.length > 0 && avoid.some(a => footprintsShare(ticket.body ? parseFootprint(ticket.body) : null, a))) continue;

    const deps = Array.isArray(ticket.depends_on) ? ticket.depends_on : [];
    if (!deps.every(isCompleted)) continue;

    const label = ticket.priority || 'P3';
    candidates.push({priority: PRIORITY_ORDER[label] ?? 3, label, name});
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates;
}

/**
 * Total unfinished work in this repo, ignoring whether dependencies are met.
 * Stall detection and the "all done" exit key off this, NOT the workable count:
 * with a linear dependency chain the workable count sits at 1 indefinitely,
 * which would read as no progress and halt a healthy loop.
 */
export function remainingTasks(data: BacklogData | null, config: WorkloopConfig): number {
  return Object.values(tickets(data)).filter(
    f => isTicket(f) && f.status === 'not_started' && isThisRepo(f, config)
  ).length;
}

/** A remaining ticket the loop cannot start, with each unfinished dependency and its status. */
export interface BlockedTicket {
  id: string;
  blockedBy: Array<{id: string; status: string}>;
}

/** Remaining tickets whose dependencies are not all completed, in the engine's priority order. */
export function blockedTickets(data: BacklogData | null, config: WorkloopConfig): BlockedTicket[] {
  const all = tickets(data);
  const out: Array<BlockedTicket & {priority: number}> = [];
  for (const [id, ticket] of Object.entries(all)) {
    if (!isTicket(ticket) || ticket.status !== 'not_started' || !isThisRepo(ticket, config)) continue;
    const deps = Array.isArray(ticket.depends_on) ? ticket.depends_on : [];
    const blockedBy = deps
      .filter(d => all[d]?.status !== 'completed')
      .map(d => ({id: d, status: typeof all[d]?.status === 'string' ? (all[d]?.status as string) : 'unknown'}));
    for (const pr of heldPrs(ticket)) blockedBy.push({id: `PR #${pr}`, status: 'open, not the loop\'s'});
    if (blockedBy.length > 0) out.push({id, blockedBy, priority: PRIORITY_ORDER[ticket.priority || 'P3'] ?? 3});
  }
  out.sort((a, b) => a.priority - b.priority);
  return out.map(({id, blockedBy}) => ({id, blockedBy}));
}

/** What the loop does before it spawns a worker: a pure function of the backlog report. */
export type StartDecision = 'spawn' | 'completed' | 'blocked_on_owner';

export function startDecision(report: Pick<BacklogReport, 'remaining' | 'workable'>): StartDecision {
  if (report.remaining === 0) return 'completed';
  return report.workable.length === 0 ? 'blocked_on_owner' : 'spawn';
}

/** One line naming each remaining ticket and what blocks it, for the event and the report. */
export function describeBlocked(blocked: BlockedTicket[]): string {
  if (blocked.length === 0) return 'tickets remain but none is workable';
  return blocked.map(b => `${b.id} blocked by ${b.blockedBy.map(x => `${x.id} (${x.status})`).join(', ')}`).join('; ');
}

export function workableCount(data: BacklogData | null, config: WorkloopConfig, avoid: Footprint[] = [], skip: readonly string[] = []): number {
  return workableTasks(data, config, avoid, skip).length;
}

/** The workable tickets in the engine's order, each with the footprint its text declares. */
function candidateTickets(data: BacklogData | null, config: WorkloopConfig, avoid: Footprint[] = [], skip: readonly string[] = []): Schedulable[] {
  const all = tickets(data);
  return workableTasks(data, config, avoid, skip).map(t => {
    const ticket = all[t.name];
    return {id: t.name, footprint: ticket?.body ? parseFootprint(ticket.body) : null, serial: ticket?.serial === true};
  });
}

/** Direct dependencies of every ticket, for following them transitively. */
function dependencyGraph(data: BacklogData | null): Record<string, string[]> {
  const graph: Record<string, string[]> = {};
  for (const [id, ticket] of Object.entries(tickets(data))) {
    if (isTicket(ticket) && Array.isArray(ticket.depends_on)) graph[id] = ticket.depends_on;
  }
  return graph;
}

export function nextTaskName(data: BacklogData | null, config: WorkloopConfig, avoid: Footprint[] = [], skip: readonly string[] = []): string | null {
  return workableTasks(data, config, avoid, skip)[0]?.name ?? null;
}

/** Model and budget for a ticket, by priority and scaled by declared effort. */
export function tierFor(
  data: BacklogData | null,
  config: WorkloopConfig,
  taskName: string | null
): Tier {
  const mbp = config.model_by_priority;
  if (!taskName) return mbp.default;
  const ticket = tickets(data)[taskName];
  const priority = typeof ticket?.priority === 'string' ? ticket.priority : '';
  const tier = mbp[priority] ?? mbp.default;
  const effort = typeof ticket?.effort === 'string' ? ticket.effort : '';
  const multiplier = config.effort_multiplier[effort] ?? 1;
  return {model: tier.model, budget: tier.budget * multiplier};
}

export function isTicketCompleted(data: BacklogData | null, taskName: string): boolean {
  return tickets(data)[taskName]?.status === 'completed';
}

export function hasTicket(data: BacklogData | null, taskName: string): boolean {
  return isTicket(tickets(data)[taskName]);
}

/**
 * What `backlog --json` prints: the workable tickets in order, what is left,
 * and the next pick. A ticket with no priority reads as P3, which is how it
 * is ordered; any other label is shown as written.
 */
export interface BacklogReport {
  workable: Array<{id: string; priority: string}>;
  remaining: number;
  next: string | null;
  /** Dependencies the text and the tracker disagree on; reconcile them. */
  anomalies: string[];
  /** Tickets the loop will not pick because an outside PR for them is open; they wait on the owner. */
  held: Array<{id: string; prs: number[]; accounts: string[]}>;
}

function heldTickets(data: BacklogData | null, config: WorkloopConfig): BacklogReport['held'] {
  return Object.entries(tickets(data))
    .filter(([, t]) => isTicket(t) && t.status === 'not_started' && isThisRepo(t, config) && heldPrs(t).length > 0)
    .map(([id, t]) => ({id, prs: heldPrs(t), accounts: (t as Ticket).held_by_accounts ?? []}));
}

export function backlogReport(data: BacklogData | null, config: WorkloopConfig, avoid: Footprint[] = [], skip: readonly string[] = []): BacklogReport {
  const workable = workableTasks(data, config, avoid, skip).map(t => ({id: t.name, priority: t.label}));
  return {workable, remaining: remainingTasks(data, config), next: workable[0]?.id ?? null, anomalies: data?.anomalies ?? [], held: heldTickets(data, config)};
}

export function formatBacklogReport(report: BacklogReport): string {
  const lines = report.workable.map(t => `${t.priority} ${t.id}`);
  for (const h of report.held) {
    const from = h.accounts.length > 0 ? ` from ${h.accounts.join(', ')}` : '';
    lines.push(`~ ${h.id} waits on the owner: ${h.prs.map(n => `PR #${n}`).join(', ')}${from} is open and not the loop's (tracker.loop_logins names the loop's other accounts)`);
  }
  for (const a of report.anomalies) lines.push(`! ${a}`);
  lines.push(`Remaining: ${report.remaining}  Next: ${report.next ?? 'none'}`);
  return lines.join('\n');
}

/**
 * The backlog as the runner sees it. The tickets are read on first use and
 * reused until `refresh()`, so one command or one iteration costs one read: a
 * tracker read spends rate limit, and the worker only changes statuses while
 * it runs, after which the runner refreshes.
 */
export interface Backlog {
  remaining(): number;
  workableCount(): number;
  next(): string | null;
  /** The workable tickets in order with their declared footprints, for the parallel scheduler. */
  candidates(): Schedulable[];
  /** The text of a workable ticket, when the tracker holds one. */
  body(ticket: string): string | null;
  /** The declared size of a ticket, when it has one. */
  effort(ticket: string): string | null;
  /** The footprint a ticket text declares; `text` is read first when given, since a ticket taken out of the Backlog loses its own. */
  footprint(ticket: string, text?: string | null): Footprint | null;
  /** Direct dependencies by ticket. */
  graph(): Record<string, string[]>;
  tier(ticket: string | null): Tier;
  isCompleted(ticket: string): boolean;
  has(ticket: string): boolean;
  report(): BacklogReport;
  /** The remaining tickets that wait on an unfinished dependency. */
  blocked(): BlockedTicket[];
  /** Read the tickets now, replacing what was read before. */
  refresh(): void;
  /** The tickets named read completed whatever was loaded, until named otherwise; an empty list clears it. */
  markCompleted(tickets: string[]): void;
  /** The `tickets` named, and any that share a footprint with one of `footprints`, are not workable until cleared; empty lists clear it. */
  avoid(footprints: Footprint[], tickets?: string[]): void;
}

function withCompleted(data: BacklogData | null, completed: string[]): BacklogData | null {
  if (data === null || completed.length === 0) return data;
  const features = {...tickets(data)};
  for (const id of completed) {
    const ticket = features[id];
    if (isTicket(ticket)) features[id] = {...ticket, status: 'completed'};
  }
  return {...data, features};
}

/** A Backlog over any loader; implementations differ only in where the tickets come from. */
export function backlogFrom(load: () => BacklogData | null, config: WorkloopConfig): Backlog {
  let read: {data: BacklogData | null} | null = null;
  let completed: string[] = [];
  const data = (): BacklogData | null => withCompleted((read ??= {data: load()}).data, completed);
  let avoided: Footprint[] = [];
  let skipped: string[] = [];
  return {
    remaining: () => remainingTasks(data(), config),
    workableCount: () => workableCount(data(), config, avoided, skipped),
    next: () => nextTaskName(data(), config, avoided, skipped),
    candidates: () => candidateTickets(data(), config, avoided, skipped),
    body: ticket => {
      const t = tickets(data())[ticket];
      return isTicket(t) && typeof t.body === 'string' ? t.body : null;
    },
    effort: ticket => {
      const t = tickets(data())[ticket];
      return isTicket(t) && typeof t.effort === 'string' ? t.effort : null;
    },
    footprint: (ticket, text) => {
      const t = tickets(data())[ticket];
      const body = text ?? (isTicket(t) && typeof t.body === 'string' ? t.body : null);
      return body ? parseFootprint(body) : null;
    },
    graph: () => dependencyGraph(data()),
    tier: ticket => tierFor(data(), config, ticket),
    isCompleted: ticket => isTicketCompleted(data(), ticket),
    has: ticket => hasTicket(data(), ticket),
    report: () => backlogReport(data(), config, avoided, skipped),
    blocked: () => blockedTickets(data(), config),
    refresh: () => {
      read = {data: load()};
    },
    markCompleted: tickets => {
      completed = tickets;
    },
    avoid: (footprints, tickets = []) => {
      avoided = footprints;
      skipped = tickets;
    },
  };
}
