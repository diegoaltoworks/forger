/**
 * The line that closes a halt on the loop's issue: without it the last comment
 * there still reads as an open halt after the loop was resumed. Pure over the
 * injected channel.
 */

import type {TerminalEvent} from '../../loop';
import type {Telling} from './tell';

/** The `item` of the `owner_told` event that records the line. */
export const RESUMED_ITEM = 'resumed';
export const RESUMED_TEXT = 'The halt is over: the loop runs again.';

/** The events the engine writes with a halt. A run that timed out, or a dead engine, is not a halt by itself. */
const HALTS: readonly string[] = ['halted', 'stalled', 'too_many_failures', 'merged_red', 'unverified'];
/** A label a person set leaves no event of its own: the supervisor's telling marks the halt, and a later pick its end. */
const TOLD_HALTS: readonly (string | undefined)[] = ['halt', 'timeout'];
const ENDS: readonly string[] = ['halt_cleared', 'recovered', 'picked'];

/** Whether the last halt ended and the owner has not been told so. */
export function resumedUntold(events: TerminalEvent[]): boolean {
  const halt = events.findLastIndex(e => HALTS.includes(e.event) || (e.event === 'owner_told' && TOLD_HALTS.includes(e.item)));
  if (halt === -1) return false;
  const since = events.slice(halt + 1);
  return since.some(e => ENDS.includes(e.event)) && !since.some(e => e.event === 'owner_told' && e.item === RESUMED_ITEM);
}

export function tellResumed(t: Pick<Telling, 'events' | 'comment' | 'warn'> & {record: () => void}): void {
  if (!t.comment || !resumedUntold(t.events)) return;
  try {
    t.comment(RESUMED_TEXT);
    t.record();
  } catch (err) {
    t.warn(`the status issue could not be told that the loop runs again: ${err instanceof Error ? err.message : String(err)}`);
  }
}
