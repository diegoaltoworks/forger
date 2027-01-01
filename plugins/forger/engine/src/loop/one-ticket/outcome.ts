/** How a run of one ticket ended, and the exit code a host tells it by. Pure. */

import type {NotStarted} from './drive';

export type TicketEnd = 'merged' | 'waiting-for-owner' | 'set-aside' | 'failed' | 'lease-held';

/** 2 is a usage error, and a signal ends with 128 and its number, so neither is used here. */
export const TICKET_EXIT_CODES: Record<TicketEnd, number> = {
  merged: 0,
  failed: 1,
  'waiting-for-owner': 3,
  'set-aside': 4,
  'lease-held': 5,
};

export interface TicketFacts {
  ticket: string;
  leaseHeld: boolean;
  /** The events this run recorded. */
  events: {event: string; ticket: string | null}[];
  completed: boolean;
  /** The ticket's pull request is the owner's to merge. */
  withOwner: boolean;
  /** The backlog holds the ticket, workable or not. */
  known: boolean;
  notStarted: NotStarted | null;
}

export function ticketEnd(f: TicketFacts): TicketEnd {
  if (f.leaseHeld) return 'lease-held';
  const recorded = (...kinds: string[]): boolean => f.events.some(e => e.ticket === f.ticket && kinds.includes(e.event));
  if (recorded('merged') || f.completed) return 'merged';
  if (recorded('set_aside', 'declined', 'probe_failed')) return 'set-aside';
  if (f.withOwner || recorded('owner_review')) return 'waiting-for-owner';
  if (f.notStarted === 'halted' || (f.notStarted === 'not-workable' && f.known)) return 'waiting-for-owner';
  return 'failed';
}
