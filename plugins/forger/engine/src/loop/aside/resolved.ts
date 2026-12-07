/**
 * Whether the owner, or anyone, has since dealt with the tickets a set-aside
 * halt names: closed, merged, or its text or labels no longer what they were
 * when it was set aside. Pure.
 */

import type {TicketFacts} from '../../ports';
import type {SetAsideEntry} from './track';

export interface TicketNow {
  closed: boolean;
  merged: boolean;
  facts: TicketFacts;
}

export function ticketFingerprint(facts: TicketFacts): string {
  return Bun.hash(JSON.stringify([[...facts.labels].sort(), facts.body])).toString(16);
}

/** The tickets still as they were. One that cannot be read, or was never read, counts as unchanged. */
export function unresolvedTickets(tickets: string[], entries: SetAsideEntry[], now: (ticket: string) => TicketNow | null): string[] {
  return tickets.filter(ticket => {
    const current = now(ticket);
    if (current === null) return true;
    if (current.closed || current.merged) return false;
    const seen = entries.find(e => e.ticket === ticket)?.seen;
    return seen === undefined || seen === ticketFingerprint(current.facts);
  });
}
