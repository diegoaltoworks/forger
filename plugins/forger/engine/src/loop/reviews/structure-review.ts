/**
 * When the loop files a whole-repo structure review: pure decisions over the
 * event record, the structure baseline and the open reviews.
 */

import {DEFAULT_REVIEW_DOCUMENT, OPEN_FROM_LAST_HEADING, type StructureReviewConfig} from '../../checks';
import type {TicketSummary} from '../../ports';
import type {TerminalEvent} from '../events';
import {mergesSinceFiled, type ReviewKind} from './schedule';

export const STRUCTURE_REVIEW_LABEL = 'structure-review';

export const STRUCTURE_REVIEW: ReviewKind = {
  label: STRUCTURE_REVIEW_LABEL,
  title: 'A structure review of the whole repository',
  template: '.forger/templates/structure-review.md',
  filedEvent: 'structure_review_filed',
};

/** Merges recorded since the last review was filed, or since the first event when none was. */
export function mergesSinceReview(events: TerminalEvent[]): number {
  return mergesSinceFiled(events, STRUCTURE_REVIEW.filedEvent);
}

type Thresholds = Pick<StructureReviewConfig, 'every_merged' | 'warnings_over'>;

export interface ReviewFacts {
  merged: number;
  baselineEntries: number;
  /** An open issue already carries the review label. */
  reviewOpen: boolean;
  /** The tickets filed from the last review that are still open. */
  openFromLast?: number[];
}

/** The tickets the last review's drafts were filed as; none when none ever were. */
export function lastReviewTickets(events: TerminalEvent[]): number[] {
  return events.findLast(e => e.event === 'structure_tickets_filed')?.filed ?? [];
}

function thresholdReached(config: Thresholds, facts: ReviewFacts): string | null {
  if (facts.reviewOpen) return null;
  if (config.every_merged > 0 && facts.merged >= config.every_merged) return `${facts.merged} tickets merged since the last review (every_merged ${config.every_merged})`;
  if (config.warnings_over > 0 && facts.baselineEntries > config.warnings_over) return `${facts.baselineEntries} entries in the structure baseline (warnings_over ${config.warnings_over})`;
  return null;
}

/** With `every_merged` off there is no merge count to end the hold, so only the tickets closing does. */
function isHeld(config: Thresholds, facts: ReviewFacts): boolean {
  if ((facts.openFromLast ?? []).length === 0) return false;
  return !(config.every_merged > 0 && facts.merged >= 2 * config.every_merged);
}

/** Why a review is due, or null. A threshold of 0 is off. */
export function reviewDue(config: Thresholds, facts: ReviewFacts): string | null {
  return isHeld(config, facts) ? null : thresholdReached(config, facts);
}

/** Why a review that reached its threshold is not filed, or null when nothing holds it. */
export function reviewHeld(config: Thresholds, facts: ReviewFacts): string | null {
  const reached = thresholdReached(config, facts);
  if (reached === null || !isHeld(config, facts)) return null;
  const tickets = (facts.openFromLast ?? []).map(n => `#${n}`).join(', ');
  return `no structure review filed: ${reached}, and tickets from the last review are open: ${tickets}`;
}

/** Whether this hold is already on record since the last review was filed or its tickets were. */
export function holdRecorded(events: TerminalEvent[]): boolean {
  const last = events.findLast(e => e.event === 'structure_review_held' || e.event === STRUCTURE_REVIEW.filedEvent || e.event === 'structure_tickets_filed');
  return last?.event === 'structure_review_held';
}

/** The review's text, naming the configured document, with the last review's open tickets listed when there are any. */
export function reviewBody(template: string, open: TicketSummary[], document: string): string {
  const text = template.replaceAll(DEFAULT_REVIEW_DOCUMENT, () => document);
  if (open.length === 0) return text;
  return [
    text.trimEnd(),
    '',
    `## ${OPEN_FROM_LAST_HEADING}`,
    '',
    `These tickets of the last review are still open. In the review document, under \`## ${OPEN_FROM_LAST_HEADING}\`, name each by its number and give its status. Do not draft any of them again.`,
    '',
    ...open.map(t => `- #${t.number} ${t.title}`),
    '',
  ].join('\n');
}
