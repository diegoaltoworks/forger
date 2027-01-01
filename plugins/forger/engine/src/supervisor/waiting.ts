/**
 * What waits on the owner, and what merged in the period being reported. Pure
 * over issues, ADR texts and merged PRs the CLI read from the tracker and the
 * checkout; no I/O.
 */

import type {TerminalEvent} from '../loop';
import {failedDeliveries, issueOfTicket, reasonSummary, ticketFromBranch, uncausedClears} from '../loop';
import {severityOf, type Severity} from './severity';
import type {OwnerItem} from './supervisor';

/** Issue labels that park a ticket until the owner decides. */
export const OWNER_LABELS: readonly string[] = ['needs-info', 'needs-human', 'needs-triage'];

export type DeskKind = 'halt' | 'blocked' | 'anomaly' | 'question' | 'review' | 'tracker_unread' | 'decision' | 'uncaused_clear' | 'failed_delivery' | 'process_change' | 'baseline' | 'baseline_unread' | 'untriaged';

/** An owner item with what the owner reads to judge it and the commands that record each answer. */
export interface DeskItem extends OwnerItem {
  kind: DeskKind;
  /** The issue or pull request the item is about. */
  number: number | null;
  /** The issue whose labels and dependents set the severity. */
  ticket: number | null;
  severity: Severity;
  evidence: string[];
  answer: string[];
}

export function deskItem(kind: DeskKind, item: OwnerItem, more: Partial<Pick<DeskItem, 'number' | 'ticket' | 'evidence' | 'answer'>> = {}): DeskItem {
  return {kind, number: null, ticket: null, severity: severityOf({kind, labels: [], awaited: false}), evidence: [], answer: [], ...item, ...more};
}

/** Each item's severity from its kind, the labels of its issue and whether other tickets wait for that issue. */
export function withSeverity(items: DeskItem[], labels: ReadonlyMap<number, readonly string[]>, awaited: ReadonlySet<number>): DeskItem[] {
  return items.map(i => ({
    ...i,
    severity: severityOf({kind: i.kind, labels: (i.ticket === null ? undefined : labels.get(i.ticket)) ?? [], awaited: i.ticket !== null && awaited.has(i.ticket)}),
  }));
}

/** The three fields the report and the digest print. */
export function ownerItem({question, recommendation, because}: OwnerItem): OwnerItem {
  return {question, recommendation, because};
}

export interface WaitingIssue {
  number: number;
  title: string;
  labels: string[];
  body: string;
}

export interface AdrText {
  /** File name, such as `0007-some-decision.md`. */
  name: string;
  text: string;
}

export interface MergedPrFact {
  number: number;
  title: string;
  /** ISO time the PR merged. */
  mergedAt: string;
}

/**
 * The recommendation a text states: the first paragraph under a
 * "Recommendation" heading, else the first line that says "I recommend" or
 * starts "Recommendation:". Null when it makes none.
 */
export function recommendationFrom(text: string): string | null {
  const lines = text.split('\n');
  const heading = lines.findIndex(l => /^#{1,6}\s+recommend/i.test(l.trim()));
  if (heading >= 0) {
    const found = leadingText(lines.slice(heading + 1));
    if (found !== null) return found;
  }
  const at = lines.findIndex(l => /^\W*(?:\*\*)?recommendations?(?:\*\*)?\s*[:-]/i.test(l.trim()) || /\bI recommend\b/i.test(l));
  if (at < 0) return null;
  return sentence((lines[at] ?? '').trim().replace(/^\W*(?:\*\*)?recommendations?\s*[:-]?\s*(?:\*\*)?\s*/i, ''));
}

/** The first sentence, without markup or a closing full stop. */
function sentence(text: string): string | null {
  const flat = text.replace(/\*\*/g, '').replace(/^(?:[-*]|\d+\.)\s+/, '').trim();
  const cut = /^(.+?[^.\s])(?:\.\s|\.$|$)/.exec(flat);
  return cut?.[1] ?? null;
}

/** The first paragraph before the next heading; a lead-in that ends with a colon gives way to the text after it. */
function leadingText(lines: string[]): string | null {
  const paras: string[][] = [];
  let cur: string[] = [];
  for (const l of lines) {
    if (/^#{1,6}\s/.test(l.trim())) break;
    if (l.trim() === '') {
      if (cur.length > 0) paras.push(cur);
      cur = [];
    } else cur.push(l.trim());
  }
  if (cur.length > 0) paras.push(cur);
  for (const p of paras) {
    const joined = p.join(' ');
    if (joined.endsWith(':') || joined.startsWith('|')) continue;
    return sentence(joined);
  }
  return null;
}

function firstLine(text: string): string {
  return text.split('\n').find(l => l.trim() !== '' && !l.startsWith('#'))?.trim() ?? '';
}

/** `setAside` holds the reason the loop recorded for each issue it set aside, by issue number. */
export function waitingIssues(issues: WaitingIssue[], setAside: ReadonlyMap<number, string> = new Map()): OwnerItem[] {
  return issues
    .filter(i => i.labels.some(l => OWNER_LABELS.includes(l)))
    .sort((a, b) => a.number - b.number)
    .map(i => {
      const label = i.labels.find(l => OWNER_LABELS.includes(l)) as string;
      const reason = label === 'needs-human' ? setAside.get(i.number) : undefined;
      return {
        question: `#${i.number} ${i.title} is ${label}`,
        recommendation: recommendationFrom(i.body) ?? 'you decide it, then relabel the issue (its text makes no recommendation)',
        because: reason !== undefined ? `the loop set it aside: ${reasonSummary(reason)}` : label === 'needs-triage' ? 'it was filed as a follow-up and no one has decided to build it' : 'a worker declined or handed it over and only you can unblock it',
      };
    });
}

export interface OwnerReviewPr {
  number: number;
  title: string;
  url: string;
}

/** Open PRs the loop built and verified and left for the owner to merge, oldest first. */
export function ownerReviewPrs(prs: OwnerReviewPr[]): OwnerItem[] {
  return [...prs]
    .sort((a, b) => a.number - b.number)
    .map(p => ({
      question: `PR #${p.number} ${p.title} is waiting for your review: ${p.url}`,
      recommendation: 'review what only you can judge, then merge it; the loop sees the merge and carries on',
      because: 'its ticket says the owner reviews, so the loop built and verified it and left the merge to you',
    }));
}

/** `answerable` is false when the backlog is a file, where `decide` and `approve` refuse. */
export function deskIssues(issues: WaitingIssue[], setAside: ReadonlyMap<number, string>, link: (issue: number) => string[], answerable: boolean): DeskItem[] {
  return [...issues]
    .sort((a, b) => a.number - b.number)
    .flatMap(i => waitingIssues([i], setAside).map(item => deskItem('question', item, {number: i.number, ticket: i.number, evidence: link(i.number), answer: answerable ? [`decide ${i.number} "<text>"`] : []})));
}

export function deskReviewPrs(prs: Array<OwnerReviewPr & {headRefName?: string; verdict?: string | null}>, answerable: boolean): DeskItem[] {
  return [...prs]
    .sort((a, b) => a.number - b.number)
    .flatMap(p => {
      const issue = issueOfTicket(ticketFromBranch(p.headRefName ?? null));
      const answer = answerable && issue !== null ? [`approve ${issue}`, `send-back --pr ${p.number} "<why>"`] : [];
      const evidence = [p.url, `${p.url}/checks`, ...(p.verdict ? [p.verdict] : [])];
      return ownerReviewPrs([p]).map(item => deskItem('review', item, {number: p.number, ticket: issue, evidence, answer}));
    });
}

export function untriagedIssues(issues: Array<{number: number; title: string; labels: string[]}>, link: (issue: number) => string[]): DeskItem[] {
  return issues
    .filter(i => i.labels.length === 0)
    .sort((a, b) => a.number - b.number)
    .map(i =>
      deskItem(
        'untriaged',
        {question: `#${i.number} ${i.title} is untriaged`, recommendation: 'triage it: label it for the loop or for your decision, or close it', because: 'it has no label at all, so neither the loop nor any other list picks it up'},
        {number: i.number, ticket: i.number, evidence: link(i.number)}
      )
    );
}

/** One approved capture that no longer matches, or whose baseline is gone. Paths are relative to the repository. */
export interface BaselineFact {
  state: string;
  how: 'changed' | 'missing';
  capture: string | null;
  baseline: string | null;
  diff: string | null;
}

/** One item for each state, since `ui approve` takes all of a state's captures at once. */
export function deskBaselines(facts: BaselineFact[]): DeskItem[] {
  return [...new Set(facts.map(f => f.state))].map(state => {
    const mine = facts.filter(f => f.state === state);
    const changed = mine.some(f => f.how === 'changed');
    const noDiff = mine.some(f => f.how === 'changed' && f.diff === null);
    return deskItem(
      'baseline',
      {
        question: `The screenshot baseline of "${state}" is ${changed ? 'changed' : 'missing'}`,
        recommendation: 'compare the images, then approve the capture if the change is meant, else fix the screen',
        because: `check ui fails until the capture matches an approved baseline${noDiff ? '; run `check ui` first to write the diff image' : ''}`,
      },
      {evidence: mine.flatMap(f => [f.capture, f.baseline, f.diff].filter((p): p is string => p !== null)), answer: [`ui approve ${state}`]}
    );
  });
}

const BLOCKS_MOST: readonly DeskKind[] = ['halt', 'review', 'question'];

/** The items that block the most work first; the rest keep the order they came in. */
export function deskOrder(items: DeskItem[]): DeskItem[] {
  const rank = (i: DeskItem): number => {
    const at = BLOCKS_MOST.indexOf(i.kind);
    return at < 0 ? BLOCKS_MOST.length : at;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}

export function formatDesk(items: DeskItem[]): string {
  if (items.length === 0) return 'Nothing waits for you.';
  return items
    .map((i, n) =>
      [
        `${n + 1}. [${i.kind}, ${i.severity} severity] ${i.question}`,
        `   I recommend ${i.recommendation}, because ${i.because}.`,
        ...i.evidence.map(e => `   evidence: ${e}`),
        ...i.answer.map(a => `   answer: ${a}`),
      ].join('\n')
    )
    .join('\n\n');
}

export function proposedAdrs(adrs: AdrText[]): OwnerItem[] {
  return adrs
    .filter(a => /^status:\s*proposed\b/im.test(a.text))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(a => {
      const title = /^#\s+(.+)$/m.exec(a.text)?.[1] ?? a.name;
      return {
        question: `ADR ${a.name.replace(/\.md$/, '')} is Proposed: ${title}`,
        recommendation: recommendationFrom(a.text) ?? 'you accept or reject it (its text makes no recommendation)',
        because: sentence(firstLine(a.text.replace(/^#.*\n+Status:.*\n+/m, ''))) ?? 'a proposed decision binds nothing until you settle it',
      };
    });
}

export interface Period {
  /** Inclusive start as an ISO time; null reports everything. */
  since: string | null;
  source: 'flag' | 'last_report' | 'none';
}

/** `--since` wins over the time of the last report; neither means the whole history. */
export function reportPeriod(sinceFlag: string | undefined, lastReportAt: string | null): Period {
  if (sinceFlag !== undefined) {
    const t = Date.parse(sinceFlag);
    if (Number.isNaN(t)) throw new Error(`--since must be a date or a time, such as 2026-11-03 or 2026-11-03T08:00:00Z; got "${sinceFlag}"`);
    return {since: new Date(t).toISOString(), source: 'flag'};
  }
  if (lastReportAt !== null && !Number.isNaN(Date.parse(lastReportAt))) return {since: new Date(lastReportAt).toISOString(), source: 'last_report'};
  return {since: null, source: 'none'};
}

/** The PRs merged inside the period, oldest first, as report lines. */
export function mergedInPeriod(prs: MergedPrFact[], period: Period, approved: ReadonlySet<number> = new Set()): string[] {
  return prs
    .filter(p => period.since === null || Date.parse(p.mergedAt) >= Date.parse(period.since))
    .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt))
    .map(p => `#${p.number} ${p.title}${approved.has(p.number) ? ' (approved ahead by you)' : ''}`);
}

/** Every halt cleared with no cause and no reason: the failure was set aside and nothing says why. */
export function uncausedClearItems(events: TerminalEvent[]): OwnerItem[] {
  return uncausedClears(events).map(e => ({
    question: `A halt was cleared with no reason (${e.at}): ${e.reason ?? 'no error recorded'}`,
    recommendation: 'file the cause as an issue, or record that it was not a defect, so the failure is not lost',
    because: 'the halt label was removed by hand, or resume ran before it needed a reason, so the failure has no recorded cause',
  }));
}

/** Every delivery that failed and that no later delivery has made good: the delivered build may be broken. */
export function failedDeliveryItems(events: TerminalEvent[]): OwnerItem[] {
  return failedDeliveries(events).map(pr => ({
    question: `The delivery after PR #${pr} failed and no later delivery has passed`,
    recommendation: 'fix what the P0 issue it filed describes, or roll the build back by hand if the pack has no rollback',
    because: 'a merged change did not deploy or did not pass its check, so the running build may not be the merged one',
  }));
}

export interface Comparison {
  /** Full commit of the engine the later replay ran on. */
  engine: string;
  /** Full commit of the engine the earlier replay ran on. */
  baseline: string;
  at: string;
}

export type ComparisonsRead = {ok: true; entries: Comparison[]} | {ok: false; problems: string[]};

/** The text of `.forger/comparisons.json`: its list, oldest first, or the problems that make it unreadable. */
export function readComparisons(text: string): ComparisonsRead {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {ok: false, problems: ['it is not JSON']};
  }
  if (!Array.isArray(raw)) return {ok: false, problems: ['it is not a list']};
  const problems: string[] = [];
  const entries: Comparison[] = [];
  raw.forEach((e: unknown, i) => {
    const o = typeof e === 'object' && e !== null ? (e as Record<string, unknown>) : {};
    const bad = ['engine', 'baseline', 'at'].filter(k => typeof o[k] !== 'string' || (o[k] as string).trim() === '');
    for (const k of bad) problems.push(`entry ${i + 1} has no ${k} as a non-empty string`);
    if (bad.length === 0) entries.push({engine: o.engine as string, baseline: o.baseline as string, at: o.at as string});
  });
  return problems.length > 0 ? {ok: false, problems} : {ok: true, entries};
}

/** The commit the next comparison starts from: the engine of the last entry; null with no entry. */
export function lastComparedCommit(entries: Comparison[]): string | null {
  return entries.length === 0 ? null : entries[entries.length - 1]?.engine ?? null;
}

export interface ProcessChange {
  commit: string;
  /** The PR number when the subject ends in `(#<n>)`, else null. */
  pr: number | null;
  subject: string;
}

/** Git log lines (`<commit><tab><subject>`, oldest first) as process changes. */
export function processChangesFromLog(log: string): ProcessChange[] {
  return log
    .split('\n')
    .filter(l => l.trim() !== '')
    .map(l => {
      const tab = l.indexOf('\t');
      const commit = tab < 0 ? l.trim() : l.slice(0, tab).trim();
      const subject = tab < 0 ? '' : l.slice(tab + 1).trim();
      const pr = /\(#(\d+)\)$/.exec(subject);
      return {commit, pr: pr === null ? null : Number(pr[1]), subject};
    });
}

export interface ProcessChanges {
  since: string;
  changes: ProcessChange[];
}

/** What the report knows of the process changes: unread, no record, a record git cannot use, or the changes. */
export type ProcessChangesRead =
  | {kind: 'unread'}
  | {kind: 'no_record'}
  | {kind: 'problems'; problems: string[]}
  | {kind: 'changes'; value: ProcessChanges};

/** The line of a change in the report: `#<pr> <subject>`, or the short commit and the subject without a PR number. */
export function processChangeLine(c: ProcessChange): string {
  return c.pr === null ? `${c.commit.slice(0, 8)} ${c.subject}` : `#${c.pr} ${c.subject}`;
}

/** The items a read of the process changes puts under "waiting on you". */
export function processChangeItems(read: ProcessChangesRead): OwnerItem[] {
  if (read.kind === 'unread') return [];
  if (read.kind === 'no_record') {
    return [{
      question: 'No comparison of two replays is recorded for this engine',
      recommendation: 'run two replays and record the first comparison in `.forger/comparisons.json` by PR',
      because: 'without a record the report cannot say which process changes no comparison has covered',
    }];
  }
  if (read.kind === 'problems') {
    return [{
      question: `The process changes since the last comparison could not be read: ${read.problems.join('; ')}`,
      recommendation: 'fix `.forger/comparisons.json`, or fetch the commit it names, then ask for the report again',
      because: 'the record or the history it points at is unusable, so the list may be incomplete',
    }];
  }
  const {since, changes} = read.value;
  if (changes.length === 0) return [];
  return [{
    question: `${changes.length} process change${changes.length === 1 ? ' has' : 's have'} merged since the last comparison, which ran on ${since}`,
    recommendation: 'run a replay with the engine at the base branch head, compare it with the last one through `measure --diff`, and record the comparison',
    because: 'a process change is assumed to help until two replays are compared',
  }];
}
