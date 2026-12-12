/** The roadmap rule: each item under a numbered section links its issue. Pure. */

export const ROADMAP_PATH = 'docs/07-roadmap.md';
export const ROADMAP_OPINION = 'docs.roadmap-issues';

export interface RoadmapProblem {
  line: number;
  rule: 'roadmap-item-no-issue' | 'roadmap-item-closed';
  detail: string;
}

const NUMBERED = /^##\s+\d+\./;
const ISSUE_LINK = /\]\([^)\s]*\/issues\/\d+[^)]*\)/;

/** `closed` holds the issue numbers the tracker says are closed; a roadmap item is built work once every issue it links is. */
/** The issue numbers an item's links name. */
export function issuesOf(text: string): number[] {
  return [...text.matchAll(/\]\([^)\s]*\/issues\/(\d+)[^)]*\)/g)].map(m => Number(m[1]));
}

export function checkRoadmap(text: string, closed: ReadonlySet<number> = new Set()): RoadmapProblem[] {
  const out: RoadmapProblem[] = [];
  let inSection = false;
  let item: {line: number; text: string} | null = null;
  const flush = (): void => {
    if (item && !ISSUE_LINK.test(item.text)) out.push({line: item.line, rule: 'roadmap-item-no-issue', detail: 'a roadmap item must link the issue that tracks it'});
    else if (item) {
      const issues = issuesOf(item.text);
      if (issues.length > 0 && issues.every(n => closed.has(n))) out.push({line: item.line, rule: 'roadmap-item-closed', detail: `the issue of a roadmap item is closed (${issues.map(n => `#${n}`).join(', ')}); built work is not listed`});
    }
    item = null;
  };
  text.split('\n').forEach((raw, i) => {
    if (/^#{1,6}\s/.test(raw)) {
      flush();
      inSection = NUMBERED.test(raw);
    } else if (inSection && /^[-*]\s/.test(raw)) {
      flush();
      item = {line: i + 1, text: raw};
    } else if (item && /^\s+\S/.test(raw)) {
      item.text += ` ${raw}`;
    } else flush();
  });
  flush();
  return out;
}
