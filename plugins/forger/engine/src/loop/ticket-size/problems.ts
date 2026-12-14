/**
 * What shows from a ticket's text and the tree that a worker would end up
 * declining it: a criterion naming a path nothing creates, a criterion that
 * can only be read after the merge, and a large ticket that gives no reason
 * for being one. Pure.
 */

import {parseCriteria} from '../verdict';

/** What the path rule asks of the checkout. */
export interface TreeFacts {
  /** Whether the path is a file or folder of the tree, or one the tree ignores. */
  has(path: string): boolean;
  /** Whether the name is a file or folder at the top of the tree. */
  hasRoot(name: string): boolean;
}

export interface SizeFacts {
  /** The ticket's declared effort. */
  effort?: string | null | undefined;
  /** Absent: no path is checked. */
  tree?: TreeFacts | undefined;
}

const PATH_CHARS = /^[\w.@+\-/[\]()]+$/;
const EXTENSION = /\.[A-Za-z][A-Za-z0-9]*$/;
/** A bare file name is a path only when it is source: data and prose names are often files the product writes. */
const SOURCE_NAME = /^[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|rb|java|kt|swift|c|h|cpp|cs|sh)$/;
const PRODUCT_NAME = /^[A-Z][a-z]+\.js$/;

function normalise(token: string): string {
  return token.replace(/:\d+(?:-\d+)?$/, '').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
}

function isPath(path: string, tree: TreeFacts): boolean {
  if (!PATH_CHARS.test(path) || /^[/@]/.test(path)) return false;
  const segments = path.split('/');
  if (segments.some(s => s === '..' || s === '...')) return false;
  if (segments.length === 1) return SOURCE_NAME.test(path) && !PRODUCT_NAME.test(path);
  // `origin/main` and `owner/repo` have the shape of a path; one of these two tells them apart.
  return tree.hasRoot(segments[0] ?? '') || EXTENSION.test(segments[segments.length - 1] ?? '');
}

/** The repository paths a text puts in backticks. A span with a space in it is a command or a name, not a path. */
export function pathsIn(text: string, tree: TreeFacts): string[] {
  const paths = [...text.matchAll(/`([^`\n]+)`/g)].map(m => normalise(m[1] ?? '')).filter(p => isPath(p, tree));
  return [...new Set(paths)];
}

/** The text under the first heading starting with `name`, its subsections included. */
export function section(body: string, name: string): string {
  const lines: string[] = [];
  let depth = 0;
  for (const line of body.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const [, hashes = '', title = ''] = heading ?? [];
    if (depth > 0 && heading && hashes.length <= depth) break;
    if (depth > 0) lines.push(line);
    else if (heading && new RegExp(`^${name}\\b`, 'i').test(title)) depth = hashes.length;
  }
  return lines.join('\n');
}

/** Whether the named sections name a path, in full or by its end. */
export function namedIn(body: string, sections: string[]): (path: string) => boolean {
  const tokens = sections
    .map(name => section(body, name))
    .join('\n')
    .split(/[\s`,;"']+/)
    .map(t => normalise(t.replace(/[.:)]+$/, '').replace(/^\(/, '')))
    .filter(t => t !== '');
  return path => tokens.some(t => t === path || t.endsWith(`/${path}`) || (/[/.]/.test(t) && path.endsWith(`/${t}`)));
}

/** "after a merge" is left alone: it speaks of the product's merges, not of this ticket's. */
const AFTER_MERGE = [
  /\bafter\s+(?:(?:the|this)\s+)?(?:merge|merging)\b(?![\s-]+(?:conflicts?|queue|commit|base)\b)/i,
  /\b(?:once|after|when)\s+(?:this|the)\s+(?:PR|pull request|change|ticket|branch)\s+(?:(?:is|has been|has)\s+)?merge[sd]\b/i,
  /\bonce\s+merged\b/i,
];

function holdsOnlyAfterMerge(criterion: string): boolean {
  const prose = criterion.replace(/`[^`]*`|"[^"]*"/g, ' ');
  return AFTER_MERGE.some(re => re.test(prose));
}

/** Whether Decisions has an entry that begins `Not split:`, written by hand or by `decide`, which dates and signs it. */
export function hasNotSplit(body: string): boolean {
  return section(body, 'decisions')
    .split('\n')
    .some(line => /^\s*(?:[-*]\s+)?(?:\d{4}-\d{2}-\d{2},\s*[^:]+:\s*)?Not split:/.test(line));
}

export function sizeProblems(body: string, facts: SizeFacts): string[] {
  const problems: string[] = [];
  const named = namedIn(body, ['what to build', 'placement']);
  const missing = new Set<string>();
  for (const {text} of parseCriteria(body)) {
    const {tree} = facts;
    if (tree) for (const path of pathsIn(text, tree)) if (!named(path) && !tree.has(path)) missing.add(path);
    if (holdsOnlyAfterMerge(text)) {
      problems.push(`"${text}" can only be read after the merge; give a check that can run before the merge, or move it to a follow-up ticket`);
    }
  }
  for (const path of missing) {
    problems.push(`a criterion names \`${path}\`, which is not in the tree; fix the path, or name it under "What to build" or "Placement" if this ticket creates it`);
  }
  if (facts.effort === 'large' && !hasNotSplit(body)) {
    problems.push('the ticket is labelled effort:large; split it, or add an entry under Decisions that begins "Not split:" and says why it cannot be');
  }
  return problems;
}
