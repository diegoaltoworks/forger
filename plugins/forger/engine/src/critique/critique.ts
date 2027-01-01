/**
 * What a critique decides, as pure functions: whether a change is one the
 * audience sees, which brief text the critic is held to, which versions are
 * compared and what two answers about them settle, which findings become
 * tickets, and how a finding reads as a ticket.
 */

import {globToRegExp} from '../checks';
import {CRITIQUE_SEVERITIES} from '../pipeline';

export type Severity = (typeof CRITIQUE_SEVERITIES)[number];

/** A critic's answer for one dimension; `a` and `b` are the versions as it was shown them. */
export interface Answer {
  name: string;
  closer: 'a' | 'b' | 'neither';
  reason: string;
}

type Version = 'before' | 'after';

export interface Comparison {
  name: string;
  closer: Version | 'neither';
  reason: string;
}

export interface Finding {
  severity: Severity;
  dimension: string;
  title: string;
  body: string;
  evidence: string;
}

/** One answer of the critic (the `critique` contract). */
export interface Critique {
  dimensions: Answer[];
  findings: Finding[];
}

export const DEFAULT_THRESHOLD: Severity = 'medium';

/** Globs that count as what the audience sees besides the project's UI paths: the captures themselves. */
const CAPTURE_GLOBS = ['docs/screenshots/**'];

/** Whether the change touches a path the audience sees. */
export function isVisualChange(changed: string[], globs: string[]): boolean {
  const res = [...globs, ...CAPTURE_GLOBS].map(globToRegExp);
  return changed.some(p => res.some(re => re.test(p)));
}

interface Source {
  /** `base`: the capture as the base had it; `frame`: an approved frame of the head. */
  from: 'base' | 'frame';
  path: string;
}

export interface Versions {
  before: Source[];
  after: string[];
}

/**
 * A changed capture is compared with its base version. A new screen has none, so
 * the approved frame stands as the version before. Null when nothing can be compared.
 */
export function planComparison(p: {captures: string[]; changed: string[]; onBase: string[]; frames: string[]}): Versions | null {
  const onBase = new Set(p.onBase);
  const changed = new Set(p.changed);
  const pairs = p.captures.filter(c => onBase.has(c) && changed.has(c));
  const fresh = p.frames.length > 0 ? p.captures.filter(c => !onBase.has(c)) : [];
  if (pairs.length + fresh.length === 0) return null;
  return {
    before: [
      ...pairs.map((path): Source => ({from: 'base', path})),
      ...(fresh.length > 0 ? p.frames.map((path): Source => ({from: 'frame', path})) : []),
    ],
    after: [...pairs, ...fresh],
  };
}

const FRAME_DIR = /docs\/design\/([A-Za-z0-9._-]+)\//g;
const FRAME_IMAGE = /\.(png|jpe?g|webp)$/i;

/** The frames a change was approved against: those of its tickets, and those its texts link. */
export function frameImages(tracked: string[], texts: string[], issues: number[]): string[] {
  const names = [...issues.map(n => `issue-${n}`), ...texts.flatMap(t => [...t.matchAll(FRAME_DIR)].map(m => m[1] as string))];
  return tracked.filter(p => FRAME_IMAGE.test(p) && names.some(n => p.startsWith(`docs/design/${n}/`)));
}

/**
 * The critic is asked twice: `first` saw the version before as A, `second` saw it
 * as B. An answer that changes with the order counts as neither.
 */
export function settle(first: Answer[], second: Answer[]): Comparison[] {
  const pick = (closer: Answer['closer'] | undefined, a: Version, b: Version): Comparison['closer'] => (closer === 'a' ? a : closer === 'b' ? b : 'neither');
  return first.map(f => {
    const one = pick(f.closer, 'before', 'after');
    const two = pick(second.find(s => s.name === f.name)?.closer, 'after', 'before');
    return one === two ? {name: f.name, closer: one, reason: f.reason} : {name: f.name, closer: 'neither', reason: 'the answer changed with the order'};
  });
}

/** Each dimension that got worse is a finding; the severity files it at the default threshold. */
export function worseFindings(comparisons: Comparison[], versions: Versions, pr: number): Finding[] {
  const earlier = versions.before.some(s => s.from === 'frame') ? 'the approved frame or the version before' : 'the version before';
  return comparisons
    .filter(c => c.closer === 'before')
    .map(c => ({
      severity: 'medium',
      dimension: c.name,
      title: `Restore the ${c.name} that PR #${pr} lost`,
      body: `On ${c.name}, ${earlier} is closer to the brief than the version after the change. ${c.reason}`,
      evidence: versions.after.join(', '),
    }));
}

export function isSeverity(s: string): s is Severity {
  return (CRITIQUE_SEVERITIES as readonly string[]).includes(s);
}

/** Findings at or above the threshold are filed; the rest are reported. Order is kept. */
export function splitFindings(findings: Finding[], threshold: Severity): {file: Finding[]; report: Finding[]} {
  const limit = CRITIQUE_SEVERITIES.indexOf(threshold);
  const file: Finding[] = [];
  const report: Finding[] = [];
  for (const f of findings) (CRITIQUE_SEVERITIES.indexOf(f.severity) <= limit ? file : report).push(f);
  return {file, report};
}

const section = (markdown: string, heading: string): string | null => {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex(l => new RegExp(`^##\\s+${heading}\\s*$`, 'i').test(l));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(l => /^#{1,2}\s/.test(l));
  const body = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
  // The template's placeholder is a prompt to the planner, not a brief.
  return body === '' || /^<[^>]*>$/s.test(body) ? null : body;
};

export interface BriefText {
  brief: string;
  references: string | null;
}

/** The verbatim brief and the reading of the references, from a plan doc; null when the doc holds no brief. */
export function briefFrom(planDoc: string): BriefText | null {
  const brief = section(planDoc, 'Brief, verbatim');
  return brief === null ? null : {brief, references: section(planDoc, 'Interpretation of references')};
}

/** A finding as the ticket the tracker gets. */
export function ticketFor(f: Finding, pr: number): {title: string; body: string} {
  return {
    title: f.title.trim(),
    body: [
      f.body.trim(),
      '',
      `Found by the critique of PR #${pr} on ${f.dimension} (${f.severity}); evidence: \`${f.evidence}\`.`,
    ].join('\n'),
  };
}

export interface CritiquePrompt {
  brief: BriefText;
  /** The approved frames, for the critic to hold both versions to. */
  frames: string[];
  /** What to look at: one unnamed set, or the two versions to compare. */
  look: {captures: string[]} | {a: string[]; b: string[]};
  /** Appended after the contract: the contract's suffix, and any problems a previous attempt had. */
  suffix: string;
  problems?: string[];
}

const listed = (heading: string, paths: string[]): string[] => (paths.length > 0 ? ['', `## ${heading}`, ...paths.map(p => `- ${p}`)] : []);

/** What the critic is given: the brief verbatim, the references, the captures to look at. Never the worker's claims. */
export function buildCritiqueInput(p: CritiquePrompt): string {
  return [
    '## Brief, verbatim',
    p.brief.brief,
    ...(p.brief.references ? ['', '## Interpretation of references', p.brief.references] : []),
    ...listed('Approved frame', p.frames),
    ...('a' in p.look ? [...listed('Version A', p.look.a), ...listed('Version B', p.look.b)] : listed('Captures to look at', p.look.captures)),
    ...(p.problems && p.problems.length > 0 ? ['', 'Your previous answer broke the contract:', ...p.problems.map(x => `- ${x}`)] : []),
    '',
    p.suffix,
  ].join('\n');
}
