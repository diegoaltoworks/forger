/**
 * The shape of a drafted ticket inside a document, and what is wrong with a
 * draft, as pure decisions. Whether a criterion can be checked is the caller's
 * rule, handed in, so it is the same one a filed ticket meets.
 */

const DRAFTS_HEADING = 'Drafted tickets';

/** Where a review gives the status of the last review's tickets that are still open. */
export const OPEN_FROM_LAST_HEADING = 'Open from the last review';

/** In the order their tickets are built. */
export const PHASES = ['enforcement', 'expand', 'migrate', 'contract'] as const;

type Phase = (typeof PHASES)[number];

export const DRAFT_SECTIONS = ['Problem', 'What to build', 'Acceptance', 'Knock-on', 'Blocked by'] as const;

type DraftSection = (typeof DRAFT_SECTIONS)[number];

export interface Draft {
  title: string;
  priority: string | null;
  phase: string | null;
  sections: Partial<Record<DraftSection, string>>;
  /** Titles of the drafts it names under `Blocked by`. */
  blockers: string[];
}

export interface DraftsDocument {
  /** The document has the section. */
  present: boolean;
  /** The text of the section before its first draft. */
  preamble: string;
  drafts: Draft[];
  /** The ticket numbers named under `Open from the last review`. */
  carried: number[];
}

/** What is wrong with the text of an `Acceptance` section. */
export type AcceptanceRule = (acceptance: string) => string[];

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*$/;
const FIELD = /^(Priority|Phase):\s*(.*?)\s*$/i;

function blockerTitles(text: string): string[] {
  return text
    .split('\n')
    .map(l => l.trim().replace(/^[-*]\s+/, '').replace(/^(["`])(.*)\1$/, '$2').trim())
    .filter(l => l !== '' && !/^none\.?$/i.test(l));
}

export function parseDrafts(markdown: string): DraftsDocument {
  const preamble: string[] = [];
  const drafts: Array<{draft: Draft; sections: Map<string, string[]>}> = [];
  let present = false;
  let inSection = false;
  let inCarried = false;
  const carried = new Set<number>();
  let fenced = false;
  let body: string[] | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced;
    const heading = fenced ? null : HEADING.exec(line);
    const level = heading?.[1]?.length ?? 0;
    const headingText = heading?.[2] ?? '';
    if (heading && level <= 2) {
      inSection = level === 2 && headingText.toLowerCase() === DRAFTS_HEADING.toLowerCase();
      present ||= inSection;
      inCarried = level === 2 && headingText.toLowerCase() === OPEN_FROM_LAST_HEADING.toLowerCase();
      body = null;
      continue;
    }
    if (inCarried) for (const m of line.matchAll(/#(\d+)/g)) carried.add(Number(m[1]));
    if (!inSection) continue;
    const current = drafts[drafts.length - 1];
    if (heading && level === 3) {
      drafts.push({draft: {title: headingText, priority: null, phase: null, sections: {}, blockers: []}, sections: new Map()});
      body = null;
    } else if (!current) {
      preamble.push(line);
    } else if (heading && level === 4) {
      body = [];
      current.sections.set(headingText.toLowerCase(), body);
    } else if (body) {
      body.push(line);
    } else {
      const field = FIELD.exec(line);
      if (field) current.draft[(field[1] ?? '').toLowerCase() === 'phase' ? 'phase' : 'priority'] = field[2] ?? null;
    }
  }
  return {
    present,
    carried: [...carried],
    preamble: preamble.join('\n').trim(),
    drafts: drafts.map(({draft, sections}) => {
      for (const name of DRAFT_SECTIONS) {
        const lines = sections.get(name.toLowerCase());
        if (lines) draft.sections[name] = lines.join('\n').trim();
      }
      return {...draft, blockers: blockerTitles(draft.sections['Blocked by'] ?? '')};
    }),
  };
}

const phaseAt = (draft: Draft): number => PHASES.indexOf(draft.phase as Phase);

/** Whether following blockers from `draft` leads back to it. */
function waitsOnItself(draft: Draft, byTitle: Map<string, Draft>): boolean {
  const seen = new Set<string>();
  const queue = [...draft.blockers];
  while (queue.length > 0) {
    const title = queue.pop() as string;
    if (title === draft.title) return true;
    if (seen.has(title)) continue;
    seen.add(title);
    queue.push(...(byTitle.get(title)?.blockers ?? []));
  }
  return false;
}

function draftProblems(draft: Draft, byTitle: Map<string, Draft>, acceptance: AcceptanceRule): string[] {
  const out: string[] = [];
  if (draft.priority === null) out.push('has no "Priority:" line');
  else if (!/^P[0-3]$/.test(draft.priority)) out.push(`has the priority "${draft.priority}"; give P0, P1, P2 or P3`);
  if (draft.phase === null) out.push('has no "Phase:" line');
  else if (phaseAt(draft) === -1) out.push(`names the phase "${draft.phase}", which does not exist; give ${PHASES.join(', ')}`);
  for (const name of DRAFT_SECTIONS) {
    const text = draft.sections[name];
    if (text === undefined) out.push(`has no "#### ${name}" section`);
    else if (text === '') out.push(`has an empty "#### ${name}" section`);
  }
  if (draft.sections.Acceptance) out.push(...acceptance(draft.sections.Acceptance));
  for (const title of draft.blockers) {
    const blocker = byTitle.get(title);
    if (!blocker) out.push(`is blocked by "${title}", which is not a draft in the file`);
    else if (phaseAt(draft) !== -1 && phaseAt(blocker) > phaseAt(draft)) out.push(`is blocked by "${title}", which is of a later phase`);
  }
  if (waitsOnItself(draft, byTitle)) out.push('is blocked by itself, directly or through other drafts');
  return out;
}

const sameTitle = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** One line per fault, naming the draft; none when every draft can be filed. `open` is the carried tickets that are still open. */
export function draftsProblems(doc: DraftsDocument, acceptance: AcceptanceRule, open: ReadonlyArray<{number: number; title: string}> = []): string[] {
  if (!doc.present) return [`there is no "## ${DRAFTS_HEADING}" section`];
  if (doc.drafts.length === 0) {
    return doc.preamble === '' || /^none\.?$/i.test(doc.preamble) ? [] : [`the "## ${DRAFTS_HEADING}" section has text and no "### <title>" draft; write each draft under its own heading, or "none"`];
  }
  const byTitle = new Map(doc.drafts.map(d => [d.title, d]));
  const repeated = doc.drafts.filter((d, i) => doc.drafts.findIndex(o => o.title === d.title) !== i).map(d => `draft "${d.title}": its title is used by another draft`);
  const again = doc.drafts.flatMap(d => open.filter(t => sameTitle(t.title, d.title)).map(t => `draft "${d.title}": #${t.number} is open under this title ("## ${OPEN_FROM_LAST_HEADING}"); do not draft it again`));
  return [...repeated, ...again, ...doc.drafts.flatMap(d => draftProblems(d, byTitle, acceptance).map(p => `draft "${d.title}": ${p}`))];
}
