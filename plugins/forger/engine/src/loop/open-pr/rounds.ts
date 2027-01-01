/**
 * The fix rounds of a pull request: each time the engine refuses it, a later
 * worker run fixes it, until the configured number of refusals gives the ticket
 * to the owner. Counted from the recorded events. Pure.
 */

interface RoundEvent {
  event: string;
  ticket: string | null;
  head?: string | undefined;
}

/** What closes a count: the ticket was merged, or has been with the owner since. */
const CLOSING = ['set_aside', 'sent_back', 'owner_review', 'merged', 'owner_merged'];

function openRounds(events: RoundEvent[], ticket: string): RoundEvent[] {
  const since = events.findLastIndex(e => e.ticket === ticket && CLOSING.includes(e.event));
  return events.slice(since + 1).filter(e => e.ticket === ticket && e.event === 'fix_round');
}

export interface FixRound {
  /** Which refusal this is, counted from 1. */
  round: number;
  /** False when a run already recorded this refusal: a later look at the same head is not another. */
  isNew: boolean;
  /** No rounds are left: the ticket goes to the owner. */
  spent: boolean;
}

/**
 * `afterRun` marks a refusal that follows a worker's run, which spends a round even when the run moved nothing.
 * `from` is the head the engine's own update replaced: no worker has had the refusal recorded there yet.
 */
export function fixRound(events: RoundEvent[], ticket: string, head: string | null, max: number, afterRun: boolean, from: string | null = head): FixRound {
  const rounds = openRounds(events, ticket);
  const last = rounds.at(-1)?.head;
  const isNew = afterRun || head === null || last === undefined || (last !== head && last !== from);
  const round = rounds.length + (isNew ? 1 : 0);
  return {round, isNew, spent: round >= max};
}
