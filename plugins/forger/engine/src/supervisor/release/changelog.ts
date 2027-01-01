/** The changelog's entry for a version, and where it goes. Pure. */

import {changeLine, type Change} from './plan';

const HEADER = '# Changelog\n\n';

/** In the order an entry lists them: what matters least to a reader comes last. */
const HEADINGS = ['Added', 'Changed', 'Fixed', 'Documentation', 'Internal'] as const;

/** A change has one heading, so the first label that matches wins: a docs ticket that is also a bug is documentation. */
function headingOf({labels}: Change): (typeof HEADINGS)[number] {
  if (labels.includes('internal')) return 'Internal';
  if (labels.includes('documentation')) return 'Documentation';
  if (labels.includes('enhancement')) return 'Added';
  return labels.includes('bug') ? 'Fixed' : 'Changed';
}

export function changelogEntry(version: string, changes: Change[]): string {
  const group = (title: string, list: Change[]) => (list.length === 0 ? [] : [`### ${title}`, '', ...list.map(c => `- ${changeLine(c)}`), '']);
  return [`## ${version}`, '', ...HEADINGS.flatMap(h => group(h, changes.filter(c => headingOf(c) === h)))].join('\n');
}

/** The entry goes above the first entry; a changelog with none gets it after its header, and a missing one is made. */
export function withEntry(existing: string | null, entry: string): string {
  const text = existing ?? HEADER;
  const at = text.search(/^## /m);
  if (at === -1) return `${text.replace(/\s*$/, '')}\n\n${entry}`;
  return `${text.slice(0, at)}${entry}\n${text.slice(at)}`;
}

/** The headings a person writes above the lists, in order; `release --write` leaves them out. */
const SUMMARY_HEADINGS = ['What is new', 'To update', 'What behaves differently'].map(h => `### ${h}`);

/** What an entry's summary lacks: it starts with the three headings, and each has a line. */
export function summaryProblems(notes: string): string[] {
  const sections = notes.split(/^(?=### )/m).filter(s => s.startsWith('### ')).map(s => {
    const [heading = '', ...lines] = s.split('\n');
    return {heading: heading.trimEnd(), empty: lines.every(l => l.trim() === '')};
  });
  const missing = SUMMARY_HEADINGS.filter(h => !sections.some(s => s.heading === h));
  if (missing.length > 0) return missing.map(h => `has no "${h}" heading`);
  if (SUMMARY_HEADINGS.some((h, i) => sections[i]?.heading !== h)) return [`does not start with ${SUMMARY_HEADINGS.map(h => `"${h}"`).join(', ')}, in that order`];
  return sections.slice(0, SUMMARY_HEADINGS.length).filter(s => s.empty).map(s => `has no line under "${s.heading}"`);
}

export function firstEntryVersion(text: string | null): string | null {
  const m = text === null ? null : /^## (\S+)\s*$/m.exec(text);
  return m?.[1] ?? null;
}

/** The body of the entry for a version, up to the next entry; null when the changelog has none for it. */
export function entryNotes(text: string | null, version: string): string | null {
  if (text === null) return null;
  const lines = text.split('\n');
  const start = lines.findIndex(l => l.trimEnd() === `## ${version}`);
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}
