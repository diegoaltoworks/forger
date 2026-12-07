/** Files the drafts through the injected tracker. A draft carries no label: a title is not a ticket. */

import type {Tracker} from '../../ports';
import {draftBody, filedNumber, unfiledParts} from './draft';

/** Reaches the whole backlog: a tracker may list oldest first, and the drafts are the newest. */
const SEARCHED = 10000;

export interface SplitResult {
  filed: number[];
  /** Why filing stopped part way; null when every unfiled part was filed. */
  error: string | null;
}

export function fileDrafts(tracker: Tracker, issue: number, parts: string[]): SplitResult {
  const filed: number[] = [];
  // Listed, not searched by title: a search index lags behind a filing made a moment ago.
  for (const part of unfiledParts(issue, parts, tracker.tickets({state: 'all', limit: SEARCHED}))) {
    const r = tracker.apply({kind: 'file', title: part, body: draftBody(issue, part), labels: []}, {whole: true});
    const number = r.exitCode === 0 ? filedNumber(r.stdout) : null;
    if (number === null) return {filed, error: `could not file "${part}": ${r.stderr.trim() || r.stdout.trim() || `exit ${r.exitCode}`}`};
    filed.push(number);
  }
  return {filed, error: null};
}
