/**
 * The day's spend, read from the events. A run is written twice, when it starts
 * with its budget and when it ends with its cost. A run with no cost counts at
 * its budget, so one still running or one a dead engine left is never free.
 * A run belongs to the UTC day it started. Pure.
 */

import type {TerminalEvent} from '../events';

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function msToNextDay(ms: number): number {
  const day = 24 * 60 * 60 * 1000;
  return day - (ms % day);
}

function settledCosts(events: TerminalEvent[]): Map<string, number> {
  return new Map(events.flatMap(e => (e.event === 'spend_settled' && e.run !== undefined && typeof e.cost_usd === 'number' ? [[e.run, e.cost_usd] as const] : [])));
}

export function spentOn(events: TerminalEvent[], day: string): number {
  const costs = settledCosts(events);
  return events
    .filter(e => e.event === 'spend_started' && e.at.startsWith(day))
    .reduce((sum, e) => sum + ((e.run === undefined ? undefined : costs.get(e.run)) ?? e.budget_usd ?? 0), 0);
}

/** What the earlier runs of a session were settled at. */
export function sessionSpent(events: TerminalEvent[], session: string): number {
  const costs = settledCosts(events);
  return events
    .filter(e => e.event === 'spend_started' && e.session === session && e.run !== undefined)
    .reduce((sum, e) => sum + (costs.get(e.run as string) ?? 0), 0);
}

export function fits(spentUsd: number, budgetUsd: number, limitUsd: number): boolean {
  // Costs are sums of fractions, which land a hair past an exact limit.
  return spentUsd + budgetUsd <= limitUsd + 1e-9;
}

export function limitReason(spentUsd: number, budgetUsd: number, limitUsd: number): string {
  const next = budgetUsd > limitUsd ? 'is larger than the whole daily limit, so it never starts until the limit is raised' : 'does not fit';
  return `$${spentUsd.toFixed(2)} of the $${limitUsd} daily limit is spent or held; the next run's budget of $${budgetUsd} ${next}. Work continues on the next UTC day`;
}
