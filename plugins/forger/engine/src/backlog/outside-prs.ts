/**
 * Open pull requests the loop did not open. They are invisible to a loop that
 * only reads issues, so it builds the same fix a contributor already offered.
 * A merged one of the loop's own for a ticket still open is the other case: the
 * work is done and the issue was not closed. The decisions here are pure; the gh
 * calls sit in github-backlog.ts.
 */

import {isLoopAccount} from '../config';

export interface OpenPr {
  number: number;
  title: string;
  /** Login of the account that opened the PR. */
  author: string;
  /** Issue numbers the PR closes by a closing reference. */
  closes: number[];
}

/** `gh pr list` fields this module reads. */
export const OPEN_PRS_COMMAND = 'gh pr list --state open --limit 100 --json number,title,author,closingIssuesReferences';

export const VIEWER_COMMAND = 'gh api user --jq .login';

export function parseOpenPrs(raw: string): OpenPr[] {
  const list: unknown = JSON.parse(raw);
  if (!Array.isArray(list)) throw new Error('expected an array of pull requests');
  return list.map(p => {
    if (typeof (p as {number?: unknown})?.number !== 'number') throw new Error('a pull request has no number');
    const pr = p as {number: number; title?: string; author?: {login?: string}; closingIssuesReferences?: Array<{number: number}>};
    return {
      number: pr.number,
      title: pr.title ?? '',
      author: pr.author?.login ?? '',
      closes: (pr.closingIssuesReferences ?? []).map(r => r.number),
    };
  });
}

/** Open PRs from accounts other than the loop's own. */
export function outsidePrs(prs: OpenPr[], accounts: string[]): OpenPr[] {
  return prs.filter(p => !isLoopAccount(p.author, accounts));
}

/** Whether a PR is about an issue: it closes it, or the title names its number. */
export function referencesIssue(pr: OpenPr, issue: number): boolean {
  return pr.closes.includes(issue) || new RegExp(`(^|[^\\w/])#${issue}(?!\\d)`).test(pr.title);
}

/** The outside PRs that hold an issue. */
export function holdingPrs(prs: OpenPr[], issue: number): OpenPr[] {
  return prs.filter(p => referencesIssue(p, issue));
}

export function outsidePrAnomaly(pr: OpenPr, holds = false): string {
  const hint = holds ? `; if ${pr.author} is an account of the loop's, list it in tracker.loop_logins` : '';
  return `PR #${pr.number} from ${pr.author} is open and the loop did not open it; triage it (docs/04-managing-the-loop.md)${hint}`;
}

export interface MergedPr {
  number: number;
  author: string;
  branch: string;
  body: string;
  mergedAt: string;
}

export function mergedPrsCommand(base: string): string {
  return `gh pr list --state merged --base '${base.replace(/'/g, `'\\''`)}' --limit 100 --json number,author,headRefName,body,mergedAt`;
}

export function parseMergedPrs(raw: string): MergedPr[] {
  const list: unknown = JSON.parse(raw);
  if (!Array.isArray(list)) throw new Error('expected an array of pull requests');
  return list.map(p => {
    if (typeof (p as {number?: unknown})?.number !== 'number') throw new Error('a pull request has no number');
    const pr = p as {number: number; author?: {login?: string}; headRefName?: string; body?: string; mergedAt?: string};
    return {number: pr.number, author: pr.author?.login ?? '', branch: pr.headRefName ?? '', body: pr.body ?? '', mergedAt: pr.mergedAt ?? ''};
  });
}

/** The latest merged PR of the loop's that names the issue, by the ticket's branch or a closing line. */
export function mergedPrNaming(prs: MergedPr[], accounts: string[], issue: number): MergedPr | null {
  const closing = new RegExp(`^\\s*(?:closes?|closed|fix(?:es|ed)?|resolves?|resolved)\\s*:?\\s+#${issue}\\b`, 'im');
  const found = prs.filter(
    p => isLoopAccount(p.author, accounts) && (p.branch === `feat/issue-${issue}` || closing.test(p.body))
  );
  return found.sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))[0] ?? null;
}

export function mergedOpenAnomaly(issue: number, pr: number): string {
  return `#${issue} is open but PR #${pr} of the loop's merged for it, so it is not picked; close it, or close and reopen it to have it built again`;
}
