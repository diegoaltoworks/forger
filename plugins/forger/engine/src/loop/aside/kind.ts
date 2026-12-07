/**
 * Whether a set-aside is the ticket's own problem or one the next ticket will
 * meet too. Only the second says anything about the loop, so a reason that
 * cannot be placed counts as shared. Pure.
 */

import type {Decision} from '../verdict';

export type AsideKind = 'ticket' | 'shared';

export interface AsideFacts {
  /** The worker stopped on a design that contradicts a guarantee. */
  conflict?: boolean;
  /** The decision recorded for the head of the run's pull request. */
  verdict?: Decision | null;
}

/** Read before the ticket's own phrases: "main is red, cause unclear" is not an unclear ticket. */
const SHARED: readonly RegExp[] = [
  /\b(credentials?|api[ -]?keys?|unauthori[sz]ed|authentication|not (logged in|authenticated)|permission denied|40[13])\b/i,
  /\btokens? (is |has |was )?(expired|missing|invalid|lacks)/i,
  /\b(network|rate limit|unreachable|could not resolve host|connection (refused|reset|timed out))\b/i,
  /\b(base( branch)?|main|master) (is |was )?(red|broken|failing)\b/i,
  /\b(untouched|clean (tree|checkout)|without (my|any) changes?|before (my|any) changes?)\b/i,
  /\bengine('s)? (source|checkout|refus)/i,
];

const TICKET: readonly RegExp[] = [
  /\b(too[ -](large|big)|unclear|ambiguous)\b/i,
  /\b(needs?|requires?|awaiting|waiting (for|on)) (an? |the )?(owner('s)? )?(decision|answer)\b/i,
  /\bowner (must|needs to|has to) (decide|choose|answer)\b/i,
  /\b(no verdict|cannot_tell|verify (said|says) (unclear|block))\b/i,
  /\bPR #\d+ .*\b(another account|not the loop's|outside)\b/i,
];

export function asideKind(reason: string, facts: AsideFacts = {}): AsideKind {
  if (facts.conflict) return 'ticket';
  if (SHARED.some(p => p.test(reason))) return 'shared';
  if (facts.verdict === 'block' || facts.verdict === 'unclear') return 'ticket';
  return TICKET.some(p => p.test(reason)) ? 'ticket' : 'shared';
}
