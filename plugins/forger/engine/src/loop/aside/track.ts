/**
 * A stop that belongs to one ticket sets that ticket aside (ADR 0020). Pure:
 * how a run of set-asides is kept, when it halts the loop, and which tickets
 * the next pick must skip.
 */

import type {Footprint} from '../../backlog';
import {ciHaltOpening} from '../ci-start/refused';
import type {AsideKind} from './kind';
import {reasonSummary} from './reasons';

/** One ticket set aside in this run, kept in the loop state so the pick and the report can name it. */
export interface SetAsideEntry {
  ticket: string;
  reason: string;
  iteration: number;
  /** What the ticket declared it touches; null when it declared nothing. */
  footprint: Footprint | null;
  /** The pick takes it again: the owner answered it, or a new run started. */
  answered?: boolean;
  /** Absent reads as shared. */
  kind?: AsideKind;
  /** The remote base head when it was set aside; a later head means something merged since. */
  base?: string;
  /** The ticket's text and labels once it was handed over, as `ticketFingerprint` reads them. */
  seen?: string;
  /** The pull request whose jobs GitHub never started; the ticket returns once it starts them. */
  ciPr?: number;
}

export interface SetAsideUpdate {
  set_aside_tasks: SetAsideEntry[];
  consecutive_set_asides: number;
  /** Why the loop halts; null while the run of set-asides is short enough. */
  halt: string | null;
}

const isShared = (e: SetAsideEntry): boolean => e.kind !== 'ticket';

/** How every halt on a run of set-asides begins; `recover` knows the halt by it. */
const HALT_OPENING = /^(Halted: )?Set aside \d+ tickets in a row/;

export function isSetAsideHalt(text: string): boolean {
  return HALT_OPENING.test(text);
}

/** The tickets a set-aside halt names. */
export function haltedTickets(reason: string): string[] {
  return [...reason.matchAll(/^- (.+?) \((?:shared|ticket)\):/gm)].flatMap(m => (m[1] === undefined ? [] : [m[1]]));
}

/**
 * Fold one finished run in. Only a set-aside for a shared cause extends the
 * run; one that is the ticket's own says nothing about the loop. A merge ends
 * the run, whether this loop made it or the base moved by other hands. The
 * loop halts when the run reaches `max`.
 */
export function setAsideUpdate(history: SetAsideEntry[], consecutive: number, aside: SetAsideEntry | null, merged: boolean, max: number): SetAsideUpdate {
  if (merged) return {set_aside_tasks: history, consecutive_set_asides: 0, halt: null};
  if (!aside) return {set_aside_tasks: history, consecutive_set_asides: consecutive, halt: null};
  const set_aside_tasks = [...history.filter(h => h.ticket !== aside.ticket), aside];
  if (!isShared(aside)) return {set_aside_tasks, consecutive_set_asides: consecutive, halt: null};
  const before = history.findLast(isShared)?.base;
  const movedSince = before !== undefined && aside.base !== undefined && before !== aside.base;
  const consecutive_set_asides = (movedSince ? 0 : consecutive) + 1;
  if (consecutive_set_asides < max) return {set_aside_tasks, consecutive_set_asides, halt: null};
  const run = set_aside_tasks.filter(isShared).slice(-consecutive_set_asides);
  return {
    set_aside_tasks,
    consecutive_set_asides,
    halt: [
      run.some(e => e.ciPr !== undefined)
        ? ciHaltOpening(consecutive_set_asides)
        : `Set aside ${consecutive_set_asides} tickets in a row for shared causes, with no merge between them. Fix what they share, then run \`recover\` or resume.`,
      ...run.map(e => `- ${e.ticket} (shared): ${reasonSummary(e.reason)}`),
    ].join('\n'),
  };
}

/** The tickets set aside for their own sake that the owner has neither answered nor finished. */
export function waitingOnOwner(history: SetAsideEntry[], isCompleted: (ticket: string) => boolean): SetAsideEntry[] {
  return history.filter(e => e.kind === 'ticket' && !e.answered && !isCompleted(e.ticket));
}

export function describeWaiting(waiting: SetAsideEntry[]): string {
  return waiting.map(e => `${e.ticket} set aside: ${reasonSummary(e.reason)}`).join('; ');
}

/**
 * What a new run keeps: the entries the count of shared causes still stands on,
 * and those that wait for CI to run, none of them held back from the pick.
 */
export function carriedRun(history: SetAsideEntry[], consecutive: number): SetAsideEntry[] {
  const counted = new Set(consecutive > 0 ? history.filter(isShared).slice(-consecutive) : []);
  return history.filter(e => counted.has(e) || e.ciPr !== undefined).map(e => ({...e, answered: true}));
}

/** The tickets the next pick must not take again until answered. */
export function avoidedTickets(history: SetAsideEntry[]): string[] {
  return history.filter(e => !e.answered).map(e => e.ticket);
}

/** The footprints the next pick must not share with: those of the tickets set aside and not answered. */
export function avoidedFootprints(history: SetAsideEntry[]): Footprint[] {
  return history.flatMap(e => (e.footprint && !e.answered ? [e.footprint] : []));
}
