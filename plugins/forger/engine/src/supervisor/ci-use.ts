/**
 * What each ticket cost in CI: the pushes to its branch and the runs they
 * started. Pure over the run list the CLI reads.
 */

import {branchTicketId, type CiRun} from './measure';
import type {Period} from './waiting';

/** The events a push to a ticket's branch or pull request starts a run with. */
const PUSH_EVENTS = ['pull_request', 'pull_request_target', 'push'];

interface TicketCiUse {
  ticket: string;
  /** Distinct head commits that started a run; a push that started none costs nothing and is not seen. */
  pushes: number;
  ci_runs: number;
}

export interface CiUse {
  /** Most runs first. */
  tickets: TicketCiUse[];
  /** The run list was cut at the read limit, so an older ticket may be undercounted. */
  truncated: boolean;
}

/** A ticket is listed when a run of it started in the period, and counted over every run read. */
export function computeCiUse(runs: CiRun[], period: Period, limit: number): CiUse {
  const since = period.since === null ? null : Date.parse(period.since);
  const byTicket = new Map<string, {shas: Set<string>; runs: number; inPeriod: boolean}>();
  for (const r of runs) {
    if (!r.headBranch.startsWith('feat/') || !PUSH_EVENTS.includes(r.event)) continue;
    const ticket = branchTicketId(r.headBranch);
    const t = byTicket.get(ticket) ?? {shas: new Set<string>(), runs: 0, inPeriod: false};
    t.runs += 1;
    if (r.headSha !== undefined) t.shas.add(r.headSha);
    if (since === null || (r.createdAt !== undefined && Date.parse(r.createdAt) >= since)) t.inPeriod = true;
    byTicket.set(ticket, t);
  }
  const tickets = [...byTicket]
    .filter(([, t]) => t.inPeriod)
    .map(([ticket, t]) => ({ticket, pushes: t.shas.size, ci_runs: t.runs}))
    .sort((a, b) => b.ci_runs - a.ci_runs || a.ticket.localeCompare(b.ticket));
  return {tickets, truncated: runs.length >= limit};
}

export function formatCiUse(c: CiUse | null): string[] {
  if (c === null) return ['- unknown: the CI runs could not be read'];
  const lines = c.tickets.map(t => `- ${t.ticket}: ${t.pushes} push(es) that started CI, ${t.ci_runs} run(s)`);
  return [
    ...(lines.length ? lines : ['- none']),
    ...(c.truncated ? ['- the run list was cut at its limit, so an older ticket may be undercounted'] : []),
  ];
}
