/**
 * The owner's answer to a ticket set aside, as a running engine learns of it:
 * `decide` records an event and the engine reads it. Pure.
 */

import {terminalEvent, type TerminalEvent} from '../events';
import {issueNumber} from '../decline';
import type {SetAsideEntry} from './track';

/** The event that says issue `issue` is back in the queue; null when the loop never set it aside. */
export function answeredEvent(events: TerminalEvent[], issue: number, answer: string, now: Date): TerminalEvent | null {
  const aside = events.findLast(e => e.event === 'set_aside' && e.ticket !== null && issueNumber(e.ticket) === issue);
  return aside ? terminalEvent('answered', aside.iteration, aside.ticket, answer, now) : null;
}

/**
 * Marks each ticket answered since it was last set aside; null when there is
 * none. A marked entry stays, so the halt on set-asides in a row still names it.
 */
export function markAnswered(history: SetAsideEntry[], events: TerminalEvent[]): SetAsideEntry[] | null {
  const last = new Map<string, string>();
  for (const e of events) {
    if (e.ticket !== null && (e.event === 'set_aside' || e.event === 'answered')) last.set(e.ticket, e.event);
  }
  const isNew = (h: SetAsideEntry): boolean => !h.answered && last.get(h.ticket) === 'answered';
  return history.some(isNew) ? history.map(h => (isNew(h) ? {...h, answered: true} : h)) : null;
}
