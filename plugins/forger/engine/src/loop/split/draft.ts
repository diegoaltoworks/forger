/**
 * Splitting a declined ticket, as pure decisions: which parts the latest
 * decline named, what a draft's body holds and which parts are filed already.
 */

import type {DeclineRecord} from '../decline';
import type {TerminalEvent} from '../events';

/** The sections every ticket body carries (`docs/03-tickets.md`). */
export const DRAFT_SECTIONS = [
  'Problem',
  'What exists',
  'What to build',
  'Acceptance',
  'Placement',
  'Guards',
  'Probe',
  'Merge',
  'Knock-on',
  'Docs, examples and help',
  'Design review',
  'Languages',
  'Decisions',
];

/**
 * The parts of the latest decline of a ticket. The engine's events keep it once
 * the engine has read the record; a record it has not read yet is on file.
 */
export function latestParts(events: TerminalEvent[], pending: DeclineRecord | null, ticket: string): string[] {
  const event = events.findLast(e => e.event === 'declined' && e.ticket === ticket);
  if (pending?.ticket === ticket && (!event || pending.at > event.at)) return pending.parts ?? [];
  return event?.parts ?? [];
}

const origin = (issue: number): string => `Split from #${issue}`;

/** The line that marks a draft as filed for a part, so a retitled draft is not filed again. */
const marker = (issue: number, part: string): string => `${origin(issue)}: ${part}`;

export function draftBody(issue: number, part: string): string {
  return `${marker(issue, part)}\n\n${DRAFT_SECTIONS.map(s => `## ${s}\n`).join('\n')}`;
}

/** The parts no ticket holds a draft of. */
export function unfiledParts(issue: number, parts: string[], tickets: Array<{title: string; body: string}>): string[] {
  const from = new RegExp(`${origin(issue)}(?!\\d)`);
  return parts.filter(
    part => !tickets.some(t => t.body.split('\n').some(l => l.trim() === marker(issue, part)) || (t.title === part && from.test(t.body)))
  );
}

/** The number at the end of the address a tracker answers a filing with. */
export function filedNumber(address: string): number | null {
  const m = address.trim().match(/(\d+)\/?$/);
  return m?.[1] !== undefined ? parseInt(m[1], 10) : null;
}
