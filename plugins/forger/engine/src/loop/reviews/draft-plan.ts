/**
 * The tickets a review's drafts become, as pure decisions: the order they are
 * filed in, what each waits on, and its text.
 */

import {DRAFT_SECTIONS, PHASES, type Draft} from '../../checks';

export const STRUCTURE_REVIEW_DOCUMENT = 'docs/review-code-structure.md';

export interface PlannedDraft {
  draft: Draft;
  /** Titles it waits on: the drafts it names and every draft of the phase before it. */
  blockers: string[];
}

/** In phase order, and within a phase after the drafts it names, so a blocker is always filed first. Takes drafts that passed `check drafts`. */
export function planDrafts(drafts: Draft[]): PlannedDraft[] {
  const planned: PlannedDraft[] = [];
  let before: string[] = [];
  for (const phase of PHASES) {
    let waiting = drafts.filter(d => d.phase === phase);
    if (waiting.length === 0) continue;
    const titles = waiting.map(d => d.title);
    while (waiting.length > 0) {
      const next = waiting.find(d => !d.blockers.some(b => waiting.some(w => w.title === b))) ?? waiting[0];
      if (next === undefined) break;
      planned.push({draft: next, blockers: [...new Set([...next.blockers, ...before])]});
      waiting = waiting.filter(d => d !== next);
    }
    before = titles;
  }
  return planned;
}

export function filedBody(draft: Draft, review: number, blockers: number[]): string {
  const sections = DRAFT_SECTIONS.map(name => {
    const text = name === 'Blocked by' ? blockers.map(n => `- #${n}`).join('\n') || 'none' : draft.sections[name];
    return `## ${name}\n\n${text}`;
  });
  return [`Drafted by the structure review #${review} (\`${STRUCTURE_REVIEW_DOCUMENT}\`), phase ${draft.phase}.`, ...sections].join('\n\n') + '\n';
}
