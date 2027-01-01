import {footprintsShare, parseFootprint, pick, schedule, type Footprint, type FolderMap, type Schedulable, type ScheduleOptions, type ScheduleReason} from '../schedule';

/** The warning for a ticket that will run alone although workers can run together, else null. */
export function footprintWarning(body: string, parallelism: number): string | null {
  if (parallelism <= 1 || parseFootprint(body) !== null) return null;
  return 'no path or module under Knock-on, so the loop runs this ticket alone; name what it touches under a "## Knock-on" heading';
}

interface HeldTicket {
  ticket: string;
  reason: ScheduleReason | 'set-aside' | 'daily-limit';
  /** The ticket it cannot run beside; null when the reason names no other. */
  other: string | null;
}

export interface FreeSlots {
  free: number;
  /** The tickets that wait; empty when there is no other workable ticket. */
  held: HeldTicket[];
}

export interface SlotInputs {
  /** Workable tickets in the engine's order; running ones may be among them. */
  candidates: Schedulable[];
  running: Schedulable[];
  parallelism: number;
  map: FolderMap;
  options?: ScheduleOptions;
  /** Tickets set aside and unanswered, with their footprints; the pick leaves out both. */
  setAside?: {tickets: string[]; footprints: Footprint[]};
  /** Whether today's spending limit leaves room to start this ticket. */
  affordable?: (ticket: string) => boolean;
}

/** Why worker slots beside the running ones stay empty; null when none does. */
export function freeSlots(i: SlotInputs): FreeSlots | null {
  const aside = i.setAside ?? {tickets: [], footprints: []};
  const running = new Set(i.running.map(r => r.id));
  const waiting = i.candidates.filter(c => !running.has(c.id));
  const isAside = (c: Schedulable): boolean => aside.tickets.includes(c.id) || aside.footprints.some(f => footprintsShare(c.footprint, f));
  const open = waiting.filter(c => !isAside(c));
  const chosen = pick(open, i.running, i.parallelism, i.map, i.options);
  const affordable = i.affordable ?? (() => true);
  const starting = chosen.filter(c => affordable(c.id));
  const free = Math.floor(i.parallelism) - i.running.length - starting.length;
  if (free <= 0) return null;

  const held: HeldTicket[] = [];
  for (const c of waiting) {
    if (starting.includes(c)) continue;
    if (isAside(c)) held.push({ticket: c.id, reason: 'set-aside', other: null});
    else if (chosen.includes(c)) held.push({ticket: c.id, reason: 'daily-limit', other: null});
    else {
      for (const other of [...i.running, ...chosen]) {
        const v = schedule(c, other, i.map, i.options);
        if (v.verdict === 'parallel') continue;
        held.push({ticket: c.id, reason: v.reason, other: other.id});
        break;
      }
    }
  }
  return {free, held};
}

export function freeSlotLines(s: FreeSlots): string[] {
  const head = `Free worker slots: ${s.free}`;
  if (s.held.length === 0) return [`${head} - no other workable ticket`];
  return [head, ...s.held.map(h => `  ${h.ticket} waits: ${h.reason}${h.other === null ? '' : ` with ${h.other}`}`)];
}

export interface ScheduleShares {
  decisions: number;
  by_reason: Record<string, {count: number; share: number}>;
}

/** The share of each reason among the decisions made since `since`; all of them when it is null. */
export function scheduleShares(decisions: Array<{at: string; reason: string}>, since: string | null): ScheduleShares {
  const from = since === null ? -Infinity : Date.parse(since);
  const within = decisions.filter(d => Date.parse(d.at) >= from);
  const counts: Record<string, number> = {};
  for (const d of within) counts[d.reason] = (counts[d.reason] ?? 0) + 1;
  return {
    decisions: within.length,
    by_reason: Object.fromEntries(Object.entries(counts).map(([reason, count]) => [reason, {count, share: count / within.length}])),
  };
}

export function scheduleShareLines(s: ScheduleShares): string[] {
  if (s.decisions === 0) return ['- none'];
  return Object.entries(s.by_reason)
    .sort(([a, x], [b, y]) => y.count - x.count || a.localeCompare(b))
    .map(([reason, v]) => `- ${reason}: ${Math.round(v.share * 100)}% (${v.count} of ${s.decisions})`);
}
