/**
 * Files the structure review spike after a merge. A project without the
 * structure pack, or not on GitHub, is left alone.
 */

import {existsSync, readFileSync} from 'fs';

import {DEFAULT_REVIEW_DOCUMENT, parseStructureBaseline, parseStructureConfig, STRUCTURE_BASELINE_PATH, STRUCTURE_PATH} from '../../checks';
import {forgerPath} from '../../config';
import type {Tracker} from '../../ports';
import {parseAllEvents, type TerminalEvent} from '../events';
import {createReviewIssue, openTickets, reviewIsOpen} from './schedule';
import {holdRecorded, lastReviewTickets, mergesSinceReview, reviewBody, reviewDue, reviewHeld, STRUCTURE_REVIEW} from './structure-review';

function read(projectRoot: string, rel: string): string | null {
  const file = forgerPath(projectRoot, rel);
  return existsSync(file) ? readFileSync(file, 'utf-8') : null;
}

export function structureReviewDocument(projectRoot: string): string {
  const text = read(projectRoot, STRUCTURE_PATH);
  return text === null ? DEFAULT_REVIEW_DOCUMENT : parseStructureConfig(text).review.document;
}

/**
 * The reason a review was filed, or null when none was. `eventsText` is the
 * event file as written; `held` hears once why open tickets keep a review back.
 */
export function fileStructureReview(projectRoot: string, tracker: Tracker, intakeLabel: string, eventsText: string, template: string, held: (reason: string) => void = () => {}): string | null {
  const configText = read(projectRoot, STRUCTURE_PATH);
  if (configText === null) return null;
  const config = parseStructureConfig(configText);
  const baselineText = read(projectRoot, STRUCTURE_BASELINE_PATH);
  const baselineEntries = baselineText === null ? 0 : parseStructureBaseline(baselineText).entries.length;
  const events: TerminalEvent[] = parseAllEvents(eventsText);
  const facts = {merged: mergesSinceReview(events), baselineEntries, reviewOpen: reviewIsOpen(tracker, STRUCTURE_REVIEW)};
  // The tracker is asked about the last review's tickets only when a review would otherwise be filed.
  if (reviewDue(config.review, facts) === null) return null;
  const open = openTickets(tracker, lastReviewTickets(events));
  const withOpen = {...facts, openFromLast: open.map(t => t.number)};
  const reason = reviewDue(config.review, withOpen);
  if (reason === null) {
    const why = reviewHeld(config.review, withOpen);
    if (why !== null && !holdRecorded(events)) held(why);
    return null;
  }
  createReviewIssue(tracker, STRUCTURE_REVIEW, intakeLabel, reviewBody(template, open, config.review.document));
  return reason;
}
