/**
 * The Backlog read from GitHub Issues (ADR 0001). One GraphQL query fetches the
 * open issues carrying the intake label, with their labels and their native
 * blocked-by issues (each with the PR or commit that closed it), plus the most
 * recently closed intake issues and those the engine closed itself - enough to see
 * the ticket an iteration just closed.
 * Older closed issues are never scanned: a dependency's status comes with the
 * blocker itself. The mapping from issues to tickets is pure and tested against
 * recorded responses; the gh call goes through an injectable runner.
 */

import type {LinkResult} from './link-blockers';
import {blockersToLink, dependencyAnomalies, heldByClosedAnomalies, parseBlockedBy} from './blocked-by';
import {type Backlog, type BacklogData, type Ticket, backlogFrom} from './backlog';
import {type WorkloopConfig, labelMatches, loopAccounts} from '../config';
import {MERGED_LABEL, type CapturingRunner} from '../ports';
import {
  OPEN_PRS_COMMAND,
  VIEWER_COMMAND,
  type OpenPr,
  holdingPrs,
  mergedOpenAnomaly,
  mergedPrNaming,
  mergedPrsCommand,
  outsidePrAnomaly,
  outsidePrs,
  parseMergedPrs,
  parseOpenPrs,
} from './outside-prs';
import {RateLimitError, TrackerUnreachableError, isRateLimited, isUnreachable, parseRateLimit} from '../loop';

interface Page<T> {
  totalCount?: number;
  nodes?: T[];
}

export interface IssueNode {
  number: number;
  state: string;
  labels?: Page<{name: string}>;
  timelineItems?: {nodes?: Array<{closer?: {__typename?: string; merged?: boolean; oid?: string} | null}>};
}

export interface TrackedIssue extends IssueNode {
  /** The issue text; its Knock-on section declares the footprint the scheduler reads. */
  body?: string;
  blockedBy?: Page<IssueNode>;
}

export type TrackerSettings = WorkloopConfig['tracker'];

/**
 * Page sizes, kept small because cost multiplies down the nesting. A list that
 * outgrows its page fails the read loudly (see truncatedLists) rather than
 * dropping a label or a blocker.
 */
export const PAGE = {issues: 30, labels: 20, blockers: 5, recentlyClosed: 20} as const;

/** The most the backlog query may cost, in GitHub rate-limit points. */
export const QUERY_COST_BUDGET = 5;

const CLOSER = `timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
  nodes { ... on ClosedEvent { closer { __typename ... on PullRequest { merged } ... on Commit { oid } } } }
}`;

const LABELS = `labels(first: ${PAGE.labels}) { totalCount nodes { name } }`;

export const ISSUES_QUERY = `query($owner: String!, $repo: String!, $label: String!, $endCursor: String) {
  repository(owner: $owner, name: $repo) {
    issues(first: ${PAGE.issues}, after: $endCursor, labels: [$label], states: [OPEN]) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number state body
        ${LABELS}
        blockedBy(first: ${PAGE.blockers}) { totalCount nodes { number state ${LABELS} ${CLOSER} } }
      }
    }
    closed: issues(first: ${PAGE.recentlyClosed}, labels: [$label], states: [CLOSED], orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { number state ${LABELS} ${CLOSER} }
    }
    delivered: issues(first: ${PAGE.recentlyClosed}, labels: ["${MERGED_LABEL}"], states: [CLOSED], orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { number state ${LABELS} ${CLOSER} }
    }
  }
}`;

function ticketId(issue: number): string {
  return `issue-${issue}`;
}

function labelsOf(issue: IssueNode): string[] {
  return (issue.labels?.nodes ?? []).map(l => l.name);
}

function isIgnored(labels: string[], tracker: TrackerSettings): boolean {
  return labels.some(l => tracker.ignore.some(p => labelMatches(l, p)));
}

function lastCloser(issue: IssueNode) {
  if (issue.state !== 'CLOSED') return null;
  const events = issue.timelineItems?.nodes ?? [];
  return events[events.length - 1]?.closer ?? null;
}

/**
 * Closed by a merged PR, from the issue's last close event. An issue closed by
 * hand, or by a PR that was closed unmerged, is not.
 */
export function closedByMergedPr(issue: IssueNode): boolean {
  const closer = lastCloser(issue);
  return closer?.__typename === 'PullRequest' && closer.merged === true;
}

/** The commit that closed the issue, when its last close event names one. */
function closingCommit(issue: IssueNode): string | null {
  const closer = lastCloser(issue);
  return closer?.__typename === 'Commit' ? (closer.oid ?? null) : null;
}

/** Whether a commit is on the base branch. */
export type OnBase = (oid: string) => boolean;

/** An issue that is a ticket: it carries the intake label and no ignored one. */
function isWork(issue: IssueNode, tracker: TrackerSettings): boolean {
  const labels = labelsOf(issue);
  return labels.includes(tracker.label) && !isIgnored(labels, tracker);
}

/**
 * A ticket's status from its issue. Only an open issue with the intake label is
 * work to start. An issue that is not work - no intake label, or an ignored
 * label - is only ever seen as a blocker: it is satisfied once closed, since a
 * decision closes without a PR.
 */
export function issueStatus(issue: IssueNode, tracker: TrackerSettings, onBase: OnBase = () => false): string {
  const labels = labelsOf(issue);
  if (!isWork(issue, tracker)) return issue.state === 'CLOSED' ? 'completed' : 'untracked';
  if (issue.state === 'CLOSED') {
    const commit = closingCommit(issue);
    return labels.includes(MERGED_LABEL) || closedByMergedPr(issue) || (commit !== null && onBase(commit)) ? 'completed' : 'closed';
  }
  if (labels.includes('owner-review')) return 'owner_review';
  if (labels.includes('needs-human')) return 'needs_human';
  if (labels.includes('deferred')) return 'deferred';
  return 'not_started';
}

export function ticketFromIssue(issue: TrackedIssue, tracker: TrackerSettings, onBase?: OnBase): Ticket {
  const labels = labelsOf(issue);
  const ticket: Ticket = {status: issueStatus(issue, tracker, onBase), issue: issue.number};
  const priority = labels.find(l => /^P[0-3]$/.test(l));
  if (priority) ticket.priority = priority;
  const effort = labels.find(l => l.startsWith('effort:'));
  if (effort) ticket.effort = effort.slice('effort:'.length);
  const blockers = issue.blockedBy?.nodes ?? [];
  if (issue.body) ticket.body = issue.body;
  if (labels.includes('serial')) ticket.serial = true;
  if (blockers.length > 0) ticket.depends_on = blockers.map(b => ticketId(b.number));
  return ticket;
}

/**
 * Tickets keyed `issue-<n>`, in issue order so equal priorities pick the older
 * issue. Ignored issues and blockers outside the fetched set are kept, never as
 * work, so their dependants can see whether they are done.
 */
export function backlogFromIssues(
  issues: TrackedIssue[],
  tracker: TrackerSettings,
  outside: OpenPr[] = [],
  onBase?: OnBase
): BacklogData {
  const features: Record<string, Ticket> = {};
  const sorted = [...issues].sort((a, b) => a.number - b.number);
  for (const issue of sorted) {
    features[ticketId(issue.number)] = isIgnored(labelsOf(issue), tracker)
      ? {status: issueStatus(issue, tracker, onBase), issue: issue.number}
      : ticketFromIssue(issue, tracker, onBase);
  }
  for (const issue of sorted) {
    for (const blocker of issue.blockedBy?.nodes ?? []) {
      const id = ticketId(blocker.number);
      if (!features[id]) features[id] = {status: issueStatus(blocker, tracker, onBase), issue: blocker.number};
    }
  }
  const anomalies: string[] = [];
  for (const issue of sorted) {
    const id = ticketId(issue.number);
    const ticket = features[id] as Ticket;
    // No body means the text was not read, so there is nothing to compare the links with.
    if (isIgnored(labelsOf(issue), tracker) || issue.body === undefined) continue;
    const native = (issue.blockedBy?.nodes ?? []).map(b => b.number);
    const declared = parseBlockedBy(issue.body);
    // A blocker outside the fetched set cannot be judged finished or not, so only known ones count.
    const known = declared.filter(n => n !== issue.number && features[ticketId(n)]);
    const added = known.filter(n => !native.includes(n)).map(ticketId);
    if (added.length > 0) ticket.depends_on = [...(ticket.depends_on ?? []), ...added];
    anomalies.push(
      ...dependencyAnomalies({number: issue.number, declared: known, native}, n => features[ticketId(n)]?.status !== 'completed')
    );
  }
  const holders = new Set<number>();
  for (const issue of sorted) {
    const ticket = features[ticketId(issue.number)] as Ticket;
    const holding = holdingPrs(outside, issue.number);
    if (ticket.status !== 'not_started' || holding.length === 0) continue;
    ticket.held_by_prs = holding.map(p => p.number);
    ticket.held_by_accounts = [...new Set(holding.map(p => p.author))];
    for (const pr of holding) holders.add(pr.number);
  }
  const open = sorted.filter(i => i.state !== 'CLOSED' && isWork(i, tracker));
  anomalies.push(
    ...heldByClosedAnomalies(
      open.map(i => (features[ticketId(i.number)] as Ticket).depends_on ?? []),
      id => {
        const blocker = features[id] as Ticket | undefined;
        return blocker?.status === 'closed' ? (blocker.issue as number) : null;
      }
    )
  );
  anomalies.push(...outside.map(pr => outsidePrAnomaly(pr, holders.has(pr.number))));
  return {features, anomalies};
}

/**
 * The issues from `gh api graphql --paginate --slurp`: an array of pages, each
 * with the open issues and the recently closed ones (repeated on every page, so
 * an issue is kept once). Anything else throws - an unreadable tracker must
 * never read as an empty backlog, or the loop would stop as if every ticket
 * were done.
 */
export function parseIssuesResponse(raw: string): TrackedIssue[] {
  if (raw.trim() === '') throw new Error('GitHub backlog: gh printed nothing');
  let pages: unknown;
  try {
    pages = JSON.parse(raw);
  } catch {
    throw new Error('GitHub backlog: gh returned invalid JSON');
  }
  if (!Array.isArray(pages)) throw new Error('GitHub backlog: expected an array of pages');
  const issues = new Map<number, TrackedIssue>();
  for (const page of pages) {
    const repo = (page as {data?: {repository?: {issues?: {nodes?: unknown}; closed?: {nodes?: unknown}; delivered?: {nodes?: unknown}}}})?.data
      ?.repository;
    const nodes = repo?.issues?.nodes;
    if (!Array.isArray(nodes)) throw new Error('GitHub backlog: a page has no issues');
    const closed = Array.isArray(repo?.closed?.nodes) ? (repo.closed.nodes as TrackedIssue[]) : [];
    const delivered = Array.isArray(repo?.delivered?.nodes) ? (repo.delivered.nodes as TrackedIssue[]) : [];
    for (const issue of [...(nodes as TrackedIssue[]), ...closed, ...delivered]) {
      if (!issues.has(issue.number)) issues.set(issue.number, issue);
    }
  }
  const truncated = truncatedLists([...issues.values()]);
  if (truncated.length > 0) {
    throw new Error(`GitHub backlog: more than a page of ${truncated.join(', ')}; raise PAGE in github-backlog.ts`);
  }
  return [...issues.values()];
}

/** The tickets whose blocker list the first query cut short; each is read whole by its own query. */
function cutShortBlockers(issues: TrackedIssue[]): TrackedIssue[] {
  return issues.filter(issue => isTruncated(issue.blockedBy));
}

function isTruncated(page: Page<unknown> | undefined): boolean {
  return typeof page?.totalCount === 'number' && page.totalCount > (page.nodes?.length ?? 0);
}

/** Label lists the query cut short; a missing label would change the pick. */
export function truncatedLists(issues: TrackedIssue[]): string[] {
  const found: string[] = [];
  for (const issue of issues) {
    if (isTruncated(issue.labels)) found.push(`labels on #${issue.number}`);
    for (const b of issue.blockedBy?.nodes ?? []) {
      if (isTruncated(b.labels)) found.push(`labels on #${b.number}`);
    }
  }
  return found;
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function issuesCommand(tracker: TrackerSettings): string {
  return [
    'gh api graphql --paginate --slurp',
    `-F owner='{owner}' -F repo='{repo}'`,
    `-f label=${shellQuote(tracker.label)}`,
    `-f query=${shellQuote(ISSUES_QUERY)}`,
  ].join(' ');
}

/** Blockers read per request when one ticket's whole list is fetched. */
const BLOCKERS_PAGE = 25;

export const BLOCKERS_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      blockedBy(first: ${BLOCKERS_PAGE}, after: $endCursor) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { number state ${LABELS} ${CLOSER} }
      }
    }
  }
}`;

export function blockersCommand(number: number): string {
  return [
    'gh api graphql --paginate --slurp',
    `-F owner='{owner}' -F repo='{repo}'`,
    `-F number=${number}`,
    `-f query=${shellQuote(BLOCKERS_QUERY)}`,
  ].join(' ');
}

/**
 * Every blocker of one ticket from `gh api graphql --paginate --slurp`. Fewer
 * nodes than the ticket's totalCount throws: a shorter list would change the pick.
 */
function parseBlockersResponse(raw: string, number: number): Page<IssueNode> {
  const fail = (why: string): Error => new Error(`GitHub backlog: the blockers of #${number} ${why}`);
  if (raw.trim() === '') throw fail('could not be read: gh printed nothing');
  let pages: unknown;
  try {
    pages = JSON.parse(raw);
  } catch {
    throw fail('could not be read: gh returned invalid JSON');
  }
  if (!Array.isArray(pages) || pages.length === 0) throw fail('could not be read: expected an array of pages');
  const nodes: IssueNode[] = [];
  let totalCount: number | undefined;
  for (const p of pages) {
    const list = (p as {data?: {repository?: {issue?: {blockedBy?: Page<IssueNode>}}}})?.data?.repository?.issue?.blockedBy;
    if (!Array.isArray(list?.nodes)) throw fail('could not be read: a page has no blockers');
    totalCount = list.totalCount;
    nodes.push(...list.nodes);
  }
  if (typeof totalCount !== 'number') throw fail('could not be read: no total count');
  const unique = [...new Map(nodes.map(n => [n.number, n])).values()];
  if (unique.length < totalCount) throw fail(`were read short: ${unique.length} of ${totalCount}`);
  const found = truncatedLists(unique.map(n => ({...n})));
  if (found.length > 0) throw new Error(`GitHub backlog: more than a page of ${found.join(', ')}; raise PAGE in github-backlog.ts`);
  return {totalCount, nodes: unique};
}

function withWholeBlockers(run: CapturingRunner, issue: TrackedIssue): TrackedIssue {
  const result = run(blockersCommand(issue.number));
  if (result.exitCode !== 0 || result.stdout.trim() === '') {
    if (isRateLimited(result.stderr) || isUnreachable(result.stderr)) throw ghFailure(run, result.exitCode, result.stderr);
    const said = result.stderr.trim() === '' ? 'nothing on stderr' : `on stderr: ${result.stderr.trim()}`;
    throw new Error(`GitHub backlog: the blockers of #${issue.number} could not be read: gh exited ${result.exitCode}, ${said}`);
  }
  return {...issue, blockedBy: parseBlockersResponse(result.stdout, issue.number)};
}

export const RATE_LIMIT_COMMAND = 'gh api rate_limit';

/**
 * Why a gh call gave no backlog, from what gh printed. A rate limit becomes a
 * RateLimitError carrying the reset, read from `gh api rate_limit` (which the
 * limit does not count).
 */
function ghFailure(run: CapturingRunner, exitCode: number, stderr: string): Error {
  if (isRateLimited(stderr)) {
    const limits = run(RATE_LIMIT_COMMAND);
    return new RateLimitError('graphql', limits.exitCode === 0 ? parseRateLimit(limits.stdout, 'graphql') : null, stderr);
  }
  if (isUnreachable(stderr)) return new TrackerUnreachableError(stderr);
  const said = stderr.trim() === '' ? 'nothing on stderr' : `on stderr: ${stderr.trim()}`;
  return new Error(`GitHub backlog: gh exited ${exitCode} with no output, ${said}`);
}

/**
 * The open PRs from other accounts. A PR list that cannot be read is not an
 * empty one: it is reported as an anomaly so the pick is not trusted silently.
 */
function readOutsidePrs(run: CapturingRunner, listed: string[] | undefined, app: string | null): {prs: OpenPr[]; anomaly: string | null; accounts: string[]} {
  const viewer = run(VIEWER_COMMAND);
  const list = run(OPEN_PRS_COMMAND);
  const accounts = loopAccounts(viewer.exitCode === 0 ? viewer.stdout.trim() : '', listed, app);
  const unread = {prs: [], anomaly: 'the open pull requests could not be read, so an outside PR for a ticket would go unseen', accounts};
  if (accounts.length === 0 || list.exitCode !== 0) return unread;
  try {
    return {prs: outsidePrs(parseOpenPrs(list.stdout), accounts), anomaly: null, accounts};
  } catch {
    return unread;
  }
}

export function compareCommand(base: string, oid: string): string {
  const branch = base.split('/').map(encodeURIComponent).join('/');
  return `gh api ${shellQuote(`repos/{owner}/{repo}/compare/${branch}...${oid}?per_page=1`)} --jq .status`;
}

/**
 * Asks the code host, since the local base branch may be behind. A commit it
 * does not know (404) is not on the base; any other failure fails the read.
 * A commit found on the base is remembered in `seen`, as it stays there.
 */
function commitsOnBase(run: CapturingRunner, base: string, seen: Set<string>): OnBase {
  return oid => {
    if (seen.has(oid)) return true;
    const result = run(compareCommand(base, oid));
    if (result.exitCode !== 0) {
      if (/\(HTTP 404\)/.test(result.stderr)) return false;
      if (isRateLimited(result.stderr) || isUnreachable(result.stderr)) throw ghFailure(run, result.exitCode, result.stderr);
      throw new Error(
        `GitHub backlog: could not read whether commit ${oid} is on ${base}: gh exited ${result.exitCode}, on stderr: ${result.stderr.trim()}`
      );
    }
    const on = ['behind', 'identical'].includes(result.stdout.trim());
    if (on) seen.add(oid);
    return on;
  };
}

export function reopenedCommand(issue: number): string {
  return `gh api ${shellQuote(`repos/{owner}/{repo}/issues/${issue}/events?per_page=100`)} --paginate --jq '.[] | select(.event == "reopened") | .created_at'`;
}

/** Reopening a ticket after the merge asks for it again; unreadable events leave it held. */
function reopenedSince(run: CapturingRunner, issue: number, mergedAt: string): boolean {
  const result = run(reopenedCommand(issue));
  return result.exitCode === 0 && result.stdout.split('\n').some(at => at.trim() > mergedAt);
}

/** Takes each open ticket whose PR already merged out of the queue, and names it. */
function holdMerged(run: CapturingRunner, data: BacklogData, issues: TrackedIssue[], tracker: TrackerSettings, base: string, accounts: string[]): string[] {
  const open = issues.filter(i => i.state !== 'CLOSED' && isWork(i, tracker));
  if (open.length === 0) return [];
  const unread = ['the merged pull requests could not be read, so a ticket already merged could be picked again'];
  const list = run(mergedPrsCommand(base));
  if (accounts.length === 0 || list.exitCode !== 0) return unread;
  let prs;
  try {
    prs = parseMergedPrs(list.stdout);
  } catch {
    return unread;
  }
  const anomalies: string[] = [];
  for (const issue of [...open].sort((a, b) => a.number - b.number)) {
    const pr = mergedPrNaming(prs, accounts, issue.number);
    if (!pr || reopenedSince(run, issue.number, pr.mergedAt)) continue;
    const ticket = data.features[ticketId(issue.number)] as Ticket;
    if (ticket.status === 'not_started') ticket.status = 'merged_open';
    anomalies.push(mergedOpenAnomaly(issue.number, pr.number));
  }
  return anomalies;
}

/** What reading the backlog may do beyond reading: link a body's Blocked by that is not linked natively. */
export interface BacklogUpkeep {
  link: (issue: number) => LinkResult;
  log: (line: string) => void;
}

/**
 * Links the declared blockers of each open ticket that are not linked natively,
 * one log line per link. Returns the anomaly lines the link made stale, and the
 * ones it could not resolve.
 */
function linkDeclared(issues: TrackedIssue[], tracker: TrackerSettings, upkeep: BacklogUpkeep): {stale: string[]; added: string[]} {
  const stale: string[] = [];
  const added: string[] = [];
  for (const issue of issues) {
    if (issue.state === 'CLOSED' || !isWork(issue, tracker) || issue.body === undefined) continue;
    const native = (issue.blockedBy?.nodes ?? []).map(b => b.number);
    if (blockersToLink(issue.number, parseBlockedBy(issue.body), native).length === 0) continue;
    try {
      const result = upkeep.link(issue.number);
      for (const n of result.linked) {
        upkeep.log(`linked #${n} as blocked-by of #${issue.number}, as its body says`);
        stale.push(`#${issue.number} lists #${n} under Blocked by but it is not linked as blocked-by`);
      }
      for (const n of result.missing) {
        added.push(`#${issue.number} lists #${n} under Blocked by but that issue does not exist, so it is not linked`);
      }
    } catch (e) {
      added.push(`#${issue.number} lists blockers that could not be linked: ${(e as Error).message}`);
    }
  }
  return {stale, added};
}

export function readIssueBacklog(
  run: CapturingRunner,
  tracker: TrackerSettings,
  base: string,
  seen: Set<string> = new Set(),
  upkeep?: BacklogUpkeep,
  app: string | null = null
): BacklogData {
  const result = run(issuesCommand(tracker));
  if (result.exitCode !== 0 || result.stdout.trim() === '') {
    throw ghFailure(run, result.exitCode, result.stderr);
  }
  const first = parseIssuesResponse(result.stdout);
  const cut = new Set(cutShortBlockers(first).map(i => i.number));
  const issues = first.map(i => (cut.has(i.number) ? withWholeBlockers(run, i) : i));
  const {prs, anomaly, accounts} = readOutsidePrs(run, tracker.loop_logins, app);
  const data = backlogFromIssues(issues, tracker, prs, commitsOnBase(run, base, seen));
  const merged = holdMerged(run, data, issues, tracker, base, accounts);
  const upkept = upkeep ? linkDeclared(issues, tracker, upkeep) : {stale: [], added: []};
  const kept = (data.anomalies ?? []).filter(a => !upkept.stale.includes(a));
  data.anomalies = [...kept, ...merged, ...upkept.added, ...(anomaly ? [anomaly] : [])];
  return data;
}

/** `appLogin` names the account of the project's GitHub App, null when it has none. */
export function githubBacklog(run: CapturingRunner, config: WorkloopConfig, upkeep?: BacklogUpkeep, appLogin: () => string | null = () => null): Backlog {
  const seen = new Set<string>();
  return backlogFrom(() => readIssueBacklog(run, config.tracker, config.base_branch, seen, upkeep, appLogin()), config);
}
