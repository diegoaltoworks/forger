/**
 * Who merges a ticket. A ticket says `when green` (the default) or `owner
 * reviews`; the latter is built, gated and verified like any other, but its PR
 * is left open for the owner, so a judgement a machine cannot make does not
 * halt the loop. An approval ahead of time lifts
 * that for one ticket, until a send-back withdraws it. Pure but for `textNow`, which asks the tracker.
 */

import type {Tracker, TrackerWrite} from '../ports';
import {DECISIONS_HEADING} from './decision';
import type {TerminalEvent} from './events';

type LabelWrite = Extract<TrackerWrite, {kind: 'labels'}>;

export const OWNER_REVIEW_LABEL = 'owner-review';

export type MergeMode = 'when green' | 'owner reviews';

/** The first non-comment line under a `Merge` heading; anything but `owner reviews` merges when green. */
export function mergeMode(body: string | null | undefined): MergeMode {
  if (!body) return 'when green';
  let inSection = false;
  for (const line of body.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const heading = /^#{1,6}\s+(.*?)\s*$/.exec(line);
    if (heading) {
      if (inSection) return 'when green';
      inSection = /^merge\s*:?$/i.test(heading[1] ?? '');
      continue;
    }
    if (inSection && line.trim() !== '') {
      return /^[`*_\s-]*owner\s+reviews\b/i.test(line.trim()) ? 'owner reviews' : 'when green';
    }
  }
  return 'when green';
}

/** The Decisions entry text that `approve` writes. */
export const APPROVAL_ENTRY = 'approved';

/** The Decisions entry text that `send-back` writes over an approval. */
export const WITHDRAWAL_ENTRY = 'approval withdrawn';

const APPROVAL_LINE = new RegExp(`^[-*]\\s+\\d{4}-\\d{2}-\\d{2},\\s[^:]+:\\s*(${APPROVAL_ENTRY}|${WITHDRAWAL_ENTRY})\\s*$`);

/** True when the latest approval or withdrawal under Decisions is the owner's approval, and nothing more than that. */
export function approvedByOwner(body: string | null | undefined): boolean {
  let inSection = false;
  let approved = false;
  for (const line of (body ?? '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    if (/^#{1,2}\s/.test(line)) inSection = line.trim() === DECISIONS_HEADING;
    else if (inSection) {
      const entry = APPROVAL_LINE.exec(line);
      if (entry) approved = entry[1] === APPROVAL_ENTRY;
    }
  }
  return approved;
}

/** Who merges now: an `owner reviews` ticket the owner approved ahead of time merges when green. */
export function effectiveMergeMode(body: string | null | undefined): MergeMode {
  return approvedByOwner(body) ? 'when green' : mergeMode(body);
}

/** An `owner reviews` ticket the owner approved ahead of time. */
export function approvedAhead(body: string | null | undefined): boolean {
  return mergeMode(body) === 'owner reviews' && approvedByOwner(body);
}

/** A held ticket's text as the tracker has it now, so an approval given or withdrawn after the backlog was read counts. */
export function textNow(tracker: Pick<Tracker, 'queue' | 'text'>, ticket: string | null, known: string | null): string | null {
  const issue = issueOfTicket(ticket);
  if (issue === null || tracker.queue !== 'tracker' || mergeMode(known) !== 'owner reviews') return known;
  try {
    return tracker.text(issue) || known;
  } catch {
    return known;
  }
}

const APPROVED_MERGE = /^PR #(\d+): approved ahead by the owner$/;

/** The reason of a `merged` event for a merge the owner approved ahead of time. */
export function approvedMergeReason(pr: number): string {
  return `PR #${pr}: approved ahead by the owner`;
}

/** The pull requests the loop merged on an approval given ahead of time. */
export function approvedMerges(events: TerminalEvent[]): Set<number> {
  return new Set(events.flatMap(e => {
    const m = e.event === 'merged' ? APPROVED_MERGE.exec(e.reason ?? '') : null;
    return m ? [Number(m[1])] : [];
  }));
}

/** Why `merge` refuses a PR whose ticket the owner merges; null when it may go on. */
export function ownerReviewRefusal(mode: MergeMode, pr: number): string | null {
  return mode === 'owner reviews'
    ? `the ticket says "owner reviews": leave PR #${pr} open for the owner to merge; the engine labels it ${OWNER_REVIEW_LABEL}`
    : null;
}

/** The issue number of a ticket id such as `issue-7`; null for any other id. */
export function issueOfTicket(ticket: string | null): number | null {
  const m = /^issue-(\d+)$/.exec(ticket ?? '');
  return m ? Number(m[1]) : null;
}

/** What an owner review marks: the pull request on the code host, as a command, and the issue on the tracker, as a write. */
export function ownerReviewLabelCommands(pr: number, issue: number | null): {pullRequest: string; issue: LabelWrite | null} {
  return {
    pullRequest: `gh pr edit ${pr} --add-label ${OWNER_REVIEW_LABEL}`,
    issue: issue === null ? null : {kind: 'labels', ticket: issue, add: [OWNER_REVIEW_LABEL], remove: []},
  };
}

export interface OwnerMergeSettlement {
  pending: string[];
  completed_tasks: string[];
  /** Tickets whose PR the owner merged since the last look. */
  completed: string[];
}

/**
 * Tickets left for the owner that the tracker now reads completed (the owner's
 * merge closed the issue) move to the completed list; the rest keep waiting.
 */
export function settleOwnerMerges(pending: string[], completedTasks: string[], isCompleted: (ticket: string) => boolean): OwnerMergeSettlement {
  const done = pending.filter(isCompleted);
  return {
    pending: pending.filter(t => !done.includes(t)),
    completed_tasks: [...completedTasks, ...done.filter(t => !completedTasks.includes(t))],
    completed: done,
  };
}
