import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join} from 'path';

import {backlogReport, formatBacklogReport} from './backlog';
import {loopAccounts, mergeConfig} from '../config';
import {
  type IssueNode,
  type TrackedIssue,
  backlogFromIssues,
  closedByMergedPr,
  githubBacklog,
  issueStatus,
  issuesCommand,
  ISSUES_QUERY,
  BLOCKERS_QUERY,
  blockersCommand,
  compareCommand,
  PAGE,
  QUERY_COST_BUDGET,
  RATE_LIMIT_COMMAND,
  parseIssuesResponse,
  readIssueBacklog,
  ticketFromIssue,
  truncatedLists,
  reopenedCommand,
} from './github-backlog';
import type {CommandResult} from '../ports';
import {graphqlCost} from './graphql-cost';
import {linkBlockers} from './link-blockers';
import {githubTracker} from '../tracker';
import {RateLimitError, openPrMove} from '../loop';
import {OPEN_PRS_COMMAND, VIEWER_COMMAND, mergedPrNaming, mergedPrsCommand} from './outside-prs';

/** A real `gh api graphql --paginate --slurp` response, recorded. */
const recorded = readFileSync(join(import.meta.dir, 'github-issues.json'), 'utf-8');

const rateLimitStderr = readFileSync(join(import.meta.dir, 'gh-rate-limit.stderr'), 'utf-8');
const rateLimitJson = readFileSync(join(import.meta.dir, 'gh-rate-limit.json'), 'utf-8');

const config = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent', ignore: ['wayfinder:*']}});
const tracker = config.tracker;

function issue(
  number: number,
  opts: {
    state?: 'OPEN' | 'CLOSED';
    labels?: string[];
    closer?: {__typename: string; merged?: boolean; oid?: string} | null;
    blockedBy?: IssueNode[];
    body?: string;
  } = {}
): TrackedIssue {
  return {
    number,
    state: opts.state ?? 'OPEN',
    labels: {nodes: (opts.labels ?? ['ready-for-agent']).map(name => ({name}))},
    timelineItems: {nodes: opts.closer === undefined ? [] : [{closer: opts.closer}]},
    blockedBy: {nodes: opts.blockedBy ?? []},
    ...(opts.body === undefined ? {} : {body: opts.body}),
  };
}

const mergedPr = {__typename: 'PullRequest', merged: true};

function page(nodes: TrackedIssue[]): unknown {
  return {data: {repository: {issues: {pageInfo: {hasNextPage: false}, nodes}}}};
}

describe('parseIssuesResponse', () => {
  test('reads the recorded response', () => {
    const issues = parseIssuesResponse(recorded);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every(i => typeof i.number === 'number')).toBe(true);
  });

  test('joins every page', () => {
    const raw = JSON.stringify([page([issue(1)]), page([issue(2)])]);
    expect(parseIssuesResponse(raw).map(i => i.number)).toEqual([1, 2]);
  });

  test('an unreadable response throws rather than reading as an empty backlog', () => {
    for (const raw of ['', 'not json', '{}', JSON.stringify([{errors: []}])]) {
      expect(() => parseIssuesResponse(raw)).toThrow(/GitHub backlog/);
    }
  });
});

describe('closedByMergedPr', () => {
  test('only a close by a merged PR counts', () => {
    expect(closedByMergedPr(issue(1, {state: 'CLOSED', closer: mergedPr}))).toBe(true);
    expect(closedByMergedPr(issue(1, {state: 'CLOSED', closer: null}))).toBe(false);
    expect(closedByMergedPr(issue(1, {state: 'CLOSED'}))).toBe(false);
    expect(
      closedByMergedPr(issue(1, {state: 'CLOSED', closer: {__typename: 'PullRequest', merged: false}}))
    ).toBe(false);
    expect(closedByMergedPr(issue(1, {state: 'CLOSED', closer: {__typename: 'Commit'}}))).toBe(false);
  });

  test('a reopened issue with an old merged close is not closed', () => {
    expect(closedByMergedPr(issue(1, {state: 'OPEN', closer: mergedPr}))).toBe(false);
  });
});

describe('issueStatus', () => {
  test('an open intake issue is not started', () => {
    expect(issueStatus(issue(1), tracker)).toBe('not_started');
  });

  test('closed by a merged PR is completed; closed any other way is not', () => {
    expect(issueStatus(issue(1, {state: 'CLOSED', closer: mergedPr}), tracker)).toBe('completed');
    expect(issueStatus(issue(1, {state: 'CLOSED', closer: null}), tracker)).toBe('closed');
  });

  test('closed by a commit is closed unless the caller says the commit is on the base', () => {
    const byCommit = issue(1, {state: 'CLOSED', closer: {__typename: 'Commit', oid: 'abc'}});
    expect(issueStatus(byCommit, tracker)).toBe('closed');
    expect(issueStatus(byCommit, tracker, oid => oid === 'abc')).toBe('completed');
  });

  test('needs-human and deferred labels carry those statuses', () => {
    expect(issueStatus(issue(1, {labels: ['ready-for-agent', 'needs-human']}), tracker)).toBe(
      'needs_human'
    );
    expect(issueStatus(issue(1, {labels: ['ready-for-agent', 'deferred']}), tracker)).toBe('deferred');
  });

  test('an issue that is not work is satisfied once closed, PR or not', () => {
    expect(issueStatus(issue(1, {labels: []}), tracker)).toBe('untracked');
    expect(issueStatus(issue(1, {labels: [], state: 'CLOSED'}), tracker)).toBe('completed');
    const decision = issue(1, {labels: ['ready-for-agent', 'wayfinder:decision']});
    expect(issueStatus(decision, tracker)).toBe('untracked');
  });
});

describe('ticketFromIssue', () => {
  test('maps priority and effort labels', () => {
    const t = ticketFromIssue(issue(7, {labels: ['ready-for-agent', 'P1', 'effort:large']}), tracker);
    expect(t).toEqual({status: 'not_started', issue: 7, priority: 'P1', effort: 'large'});
  });

  test('maps native blocked-by to depends_on', () => {
    const t = ticketFromIssue(issue(7, {blockedBy: [issue(3), issue(5)]}), tracker);
    expect(t.depends_on).toEqual(['issue-3', 'issue-5']);
  });

  test('a label that only looks like a priority is ignored', () => {
    expect(ticketFromIssue(issue(7, {labels: ['ready-for-agent', 'P9']}), tracker).priority).toBeUndefined();
  });
});

describe('backlogFromIssues', () => {
  test('orders by priority, then by issue number, and respects blocked-by', () => {
    const issues = [
      issue(9, {labels: ['ready-for-agent', 'P0'], blockedBy: [issue(4)]}),
      issue(6),
      issue(4, {labels: ['ready-for-agent', 'P1']}),
      issue(2),
      issue(1, {state: 'CLOSED', closer: mergedPr, labels: ['ready-for-agent', 'P0']}),
    ];
    expect(backlogReport(backlogFromIssues(issues, tracker), config)).toEqual({
      workable: [
        {id: 'issue-4', priority: 'P1'},
        {id: 'issue-2', priority: 'P3'},
        {id: 'issue-6', priority: 'P3'},
      ],
      remaining: 4,
      next: 'issue-4',
      anomalies: [],
      held: [],
    });
  });

  test('a ticket blocked by an owner-reviews ticket waits until its PR merges', () => {
    const waiting = issue(1, {labels: ['ready-for-agent', 'owner-review']});
    const open = backlogFromIssues([waiting, issue(2, {blockedBy: [waiting]}), issue(3, {labels: ['ready-for-agent', 'P0']})], tracker);
    expect(open.features['issue-1']).toMatchObject({status: 'owner_review'});
    expect(backlogReport(open, config).workable.map(w => w.id)).toEqual(['issue-3']);

    const merged = issue(1, {state: 'CLOSED', closer: mergedPr, labels: ['ready-for-agent', 'owner-review']});
    const after = backlogFromIssues([merged, issue(2, {blockedBy: [merged]})], tracker);
    expect(after.features['issue-1']).toMatchObject({status: 'completed'});
    expect(backlogReport(after, config).workable.map(w => w.id)).toEqual(['issue-2']);
  });

  test('a blocker closed without a merged PR still blocks', () => {
    const blocker = issue(1, {state: 'CLOSED', closer: null});
    const data = backlogFromIssues([blocker, issue(2, {blockedBy: [blocker]})], tracker);
    expect(backlogReport(data, config).workable).toEqual([]);
  });

  test('a blocker outside the intake set is tracked by its own state', () => {
    const open = issue(50, {labels: []});
    const closed = issue(51, {labels: ['wayfinder:decision'], state: 'CLOSED'});
    const data = backlogFromIssues(
      [issue(2, {blockedBy: [open]}), issue(3, {blockedBy: [closed]})],
      tracker
    );
    expect(data.features['issue-50']).toEqual({status: 'untracked', issue: 50});
    expect(data.features['issue-51']).toEqual({status: 'completed', issue: 51});
    expect(backlogReport(data, config)).toEqual({
      workable: [{id: 'issue-3', priority: 'P3'}],
      remaining: 2,
      next: 'issue-3',
      anomalies: [],
      held: [],
    });
  });

  test('ignored issues are never work, only when configured', () => {
    const issues = [issue(1, {labels: ['ready-for-agent', 'wayfinder:map']}), issue(2)];
    expect(backlogReport(backlogFromIssues(issues, tracker), config).workable).toEqual([
      {id: 'issue-2', priority: 'P3'},
    ]);
    const unfiltered = mergeConfig({});
    expect(backlogReport(backlogFromIssues(issues, unfiltered.tracker), unfiltered).remaining).toBe(2);
  });

  test('an ignored intake issue blocks until closed, then releases its dependants', () => {
    const labels = ['ready-for-agent', 'wayfinder:decision'];
    const open = issue(1, {labels});
    const blocked = (decision: TrackedIssue) => [decision, issue(2, {blockedBy: [decision]})];
    expect(backlogReport(backlogFromIssues(blocked(open), tracker), config).workable).toEqual([]);
    const closed = issue(1, {labels, state: 'CLOSED', closer: null});
    expect(backlogReport(backlogFromIssues(blocked(closed), tracker), config).next).toBe('issue-2');
  });

  test('the recorded response maps to a consistent backlog', () => {
    const data = backlogFromIssues(parseIssuesResponse(recorded), tracker);
    const report = backlogReport(data, config);
    for (const t of Object.values(data.features) as Array<{status: string; depends_on?: string[]}>) {
      for (const dep of t.depends_on ?? []) expect(data.features[dep]).toBeDefined();
    }
    expect(report.next).toBe(report.workable[0]?.id ?? null);
    expect(report.remaining).toBeGreaterThanOrEqual(report.workable.length);
  });
});

const ok = (stdout: string): CommandResult => ({stdout, stderr: '', exitCode: 0});

describe('githubBacklog', () => {
  test('reads tickets once from a gh graphql call with the intake label, until refreshed', () => {
    const calls: string[] = [];
    const backlog = githubBacklog(cmd => {
      if (cmd === VIEWER_COMMAND) return ok('loop\n');
      if (cmd === OPEN_PRS_COMMAND || cmd === mergedPrsCommand('main')) return ok('[]');
      calls.push(cmd);
      return ok(JSON.stringify([page([issue(3, {labels: ['ready-for-agent', 'P0']})])]));
    }, config);
    expect(backlog.next()).toBe('issue-3');
    expect(backlog.tier('issue-3')).toEqual(config.model_by_priority.P0);
    backlog.report();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toStartWith('gh api graphql --paginate --slurp');
    expect(calls[0]).toContain("-f label='ready-for-agent'");
    backlog.refresh();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toBe(calls[0]);
  });

  test('empty output throws with what gh printed on stderr, not a guess', () => {
    const failed = githubBacklog(() => ({stdout: '', stderr: 'HTTP 500: Internal Server Error', exitCode: 1}), config);
    expect(() => failed.remaining()).toThrow('GitHub backlog: gh exited 1 with no output, on stderr: HTTP 500: Internal Server Error');
    const silent = githubBacklog(() => ok(''), config);
    expect(() => silent.remaining()).toThrow('GitHub backlog: gh exited 0 with no output, nothing on stderr');
  });

  test("gh's rate-limit stderr is a rate-limit infrastructure error with the reset time", () => {
    const calls: string[] = [];
    const backlog = githubBacklog(cmd => {
      calls.push(cmd);
      if (cmd === RATE_LIMIT_COMMAND) return ok(rateLimitJson);
      return {stdout: '', stderr: rateLimitStderr, exitCode: 1};
    }, config);
    let error: unknown;
    try {
      backlog.remaining();
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(RateLimitError);
    const limited = error as RateLimitError;
    expect(limited.window).toEqual({resource: 'graphql', limit: 5000, remaining: 0, resetAt: 1793703600000});
    expect(limited.message).toContain('Infrastructure error (rate_limit)');
    expect(limited.message).toContain('GitHub graphql rate limit (5000 an hour)');
    expect(limited.message).toContain(`resets at ${new Date(1793703600000).toISOString()}`);
    expect(calls).toEqual([calls[0] ?? '', RATE_LIMIT_COMMAND]);
  });

  test('a rate limit whose reset cannot be read still reads as a rate limit', () => {
    const backlog = githubBacklog(
      cmd => (cmd === RATE_LIMIT_COMMAND ? {stdout: '', stderr: 'boom', exitCode: 1} : {stdout: '', stderr: rateLimitStderr, exitCode: 1}),
      config
    );
    expect(() => backlog.remaining()).toThrow(/rate_limit.*reset time unknown/);
  });
});

describe('the backlog query cost', () => {
  test('stays within its budget', () => {
    expect(graphqlCost(ISSUES_QUERY)).toBeLessThanOrEqual(QUERY_COST_BUDGET);
  });

  test('a page size raised past the budget breaks it', () => {
    const raised = ISSUES_QUERY.replace(`blockedBy(first: ${PAGE.blockers})`, 'blockedBy(first: 50)');
    expect(raised).not.toBe(ISSUES_QUERY);
    expect(graphqlCost(raised)).toBeGreaterThan(QUERY_COST_BUDGET);
  });
});

describe('parseIssuesResponse with recently closed issues', () => {
  function pageWithClosed(nodes: TrackedIssue[], closed: TrackedIssue[]): unknown {
    return {data: {repository: {issues: {nodes}, closed: {nodes: closed}}}};
  }

  test('keeps each issue once though the closed list repeats on every page', () => {
    const done = issue(1, {state: 'CLOSED', closer: mergedPr});
    const raw = JSON.stringify([pageWithClosed([issue(2)], [done]), pageWithClosed([issue(3)], [done])]);
    expect(parseIssuesResponse(raw).map(i => i.number).sort()).toEqual([1, 2, 3]);
    expect(backlogFromIssues(parseIssuesResponse(raw), tracker).features['issue-1']).toMatchObject({status: 'completed'});
  });

  test('a list longer than its page fails the read instead of dropping entries', () => {
    expect(truncatedLists([{...issue(4), labels: {totalCount: 3, nodes: [{name: 'a'}]}}])).toEqual(['labels on #4']);
  });
});

describe('issuesCommand', () => {
  test('quotes a label containing a single quote', () => {
    expect(issuesCommand({...tracker, label: "it's ready"})).toContain(`-f label='it'\\''s ready'`);
  });
});

describe('a blocker written only in the body', () => {
  const blocked = '## What\n\nx\n\n## Blocked by\n\n- #81\n';

  test('is a dependency: the ticket is not workable, and the mismatch is reported', () => {
    const data = backlogFromIssues([issue(81), issue(82, {body: blocked})], tracker);
    const report = backlogReport(data, config);
    expect(report.workable.map(w => w.id)).toEqual(['issue-81']);
    expect(report.anomalies).toEqual(['#82 lists #81 under Blocked by but it is not linked as blocked-by']);
  });

  test('a closed blocker no longer blocks and is not reported', () => {
    const data = backlogFromIssues([issue(81, {state: 'CLOSED', closer: mergedPr}), issue(82, {body: blocked})], tracker);
    const report = backlogReport(data, config);
    expect(report.workable.map(w => w.id)).toEqual(['issue-82']);
    expect(report.anomalies).toEqual([]);
  });

  test('a native blocker the body omits is reported but still blocks', () => {
    const data = backlogFromIssues([issue(81), issue(82, {blockedBy: [issue(81)], body: '## Blocked by\n\nNone'})], tracker);
    const report = backlogReport(data, config);
    expect(report.workable.map(w => w.id)).toEqual(['issue-81']);
    expect(report.anomalies).toEqual(['#82 is linked as blocked by #81 but its Blocked by section does not list it']);
  });

  test('both agreeing report nothing, and the blocker is listed once', () => {
    const data = backlogFromIssues([issue(81), issue(82, {blockedBy: [issue(81)], body: blocked})], tracker);
    expect(backlogReport(data, config).anomalies).toEqual([]);
    expect((data.features['issue-82'] as {depends_on: string[]}).depends_on).toEqual(['issue-81']);
  });
});

describe('an open outside PR', () => {
  const ready = ['ready-for-agent', 'P1'];
  const prs = (list: unknown[]) => JSON.stringify(list);
  const tracked = (prList: unknown, viewer = 'loop') =>
    githubBacklog(cmd => {
      if (cmd === VIEWER_COMMAND) return ok(`${viewer}\n`);
      if (cmd === mergedPrsCommand('main')) return ok('[]');
      if (cmd === OPEN_PRS_COMMAND) return typeof prList === 'string' && prList === 'fail' ? {stdout: '', stderr: 'boom', exitCode: 1} : ok(prs(prList as unknown[]));
      return ok(JSON.stringify([page([issue(3, {labels: ready}), issue(4, {labels: ['ready-for-agent', 'P2']})])]));
    }, config);

  test('an open outside PR for a ticket holds the pick', () => {
    const backlog = tracked([{number: 188, title: 'fix the thing', author: {login: 'someone'}, closingIssuesReferences: [{number: 3}]}]);
    expect(backlog.next()).toBe('issue-4');
    const report = backlog.report();
    expect(report.held).toEqual([{id: 'issue-3', prs: [188], accounts: ['someone']}]);
    expect(report.remaining).toBe(2);
    expect(backlog.blocked().map(b => b.id)).toEqual(['issue-3']);
    expect(backlog.blocked()[0]?.blockedBy[0]?.id).toBe('PR #188');
  });

  test('the issue number in the title holds the ticket too', () => {
    const backlog = tracked([{number: 9, title: 'Fix #3 properly', author: {login: 'someone'}, closingIssuesReferences: []}]);
    expect(backlog.report().held).toEqual([{id: 'issue-3', prs: [9], accounts: ['someone']}]);
  });

  test('a longer number in the title does not match', () => {
    const backlog = tracked([{number: 9, title: 'Fix #33', author: {login: 'someone'}, closingIssuesReferences: []}]);
    expect(backlog.report().held).toEqual([]);
  });

  test("the loop's own PR holds nothing", () => {
    const backlog = tracked([{number: 5, title: 'feat: x', author: {login: 'Loop'}, closingIssuesReferences: [{number: 3}]}]);
    expect(backlog.next()).toBe('issue-3');
    expect(backlog.report().anomalies).toEqual([]);
  });

  test('an outside PR is an anomaly even when it references no ticket', () => {
    const backlog = tracked([{number: 7, title: 'docs', author: {login: 'someone'}, closingIssuesReferences: []}]);
    expect(backlog.report().anomalies).toEqual([expect.stringContaining('PR #7 from someone')]);
    expect(backlog.next()).toBe('issue-3');
  });

  test('an unreadable PR list is reported, not read as none', () => {
    const backlog = tracked('fail');
    expect(backlog.report().anomalies).toEqual([expect.stringContaining('could not be read')]);
  });
});

describe('a ticket with more blockers than a page', () => {
  const blockerIds = Array.from({length: PAGE.blockers + 2}, (_, i) => 100 + i);
  const cutShort = (): TrackedIssue => ({
    ...issue(2),
    blockedBy: {totalCount: blockerIds.length, nodes: blockerIds.slice(0, PAGE.blockers).map(n => issue(n))},
  });
  const blockersPage = (ids: number[], total = blockerIds.length): unknown => ({
    data: {repository: {issue: {blockedBy: {totalCount: total, nodes: ids.map(n => issue(n))}}}},
  });
  const reader = (blockers: (cmd: string) => CommandResult, calls: string[] = []) => (cmd: string): CommandResult => {
    calls.push(cmd);
    if (cmd === VIEWER_COMMAND) return ok('loop\n');
    if (cmd === OPEN_PRS_COMMAND) return ok('[]');
    if (cmd === RATE_LIMIT_COMMAND) return ok(rateLimitJson);
    if (cmd.includes('number=')) return blockers(cmd);
    return ok(JSON.stringify([page([cutShort(), issue(3)])]));
  };

  test('a ticket with more blockers than a page depends on every one of them', () => {
    const read = reader(() => ok(JSON.stringify([blockersPage(blockerIds.slice(0, 4)), blockersPage(blockerIds.slice(4))])));
    const data = readIssueBacklog(read, tracker, 'main');
    expect((data.features['issue-2'] as {depends_on?: string[]}).depends_on).toEqual(blockerIds.map(n => `issue-${n}`));
  });

  test('the second blockers query runs only for tickets whose blockers were cut short', () => {
    const calls: string[] = [];
    readIssueBacklog(reader(() => ok(JSON.stringify([blockersPage(blockerIds)])), calls), tracker, 'main');
    expect(calls.filter(c => c.includes('number='))).toEqual([blockersCommand(2)]);
    const plain: string[] = [];
    readIssueBacklog(
      cmd => {
        plain.push(cmd);
        if (cmd === VIEWER_COMMAND) return ok('loop\n');
        if (cmd === OPEN_PRS_COMMAND) return ok('[]');
        return ok(JSON.stringify([page([issue(3)])]));
      },
      tracker,
      'main'
    );
    expect(plain.filter(c => c.includes('number='))).toEqual([]);
  });

  test('a second blockers read that fails fails the backlog read and names the ticket', () => {
    for (const out of [{stdout: '', stderr: 'HTTP 500', exitCode: 1}, ok('')]) {
      expect(() => readIssueBacklog(reader(() => out), tracker, 'main')).toThrow(/blockers of #2 could not be read/);
    }
  });

  test('a second blockers read that is not JSON fails the backlog read', () => {
    expect(() => readIssueBacklog(reader(() => ok('{oops')), tracker, 'main')).toThrow(/blockers of #2 could not be read: gh returned invalid JSON/);
  });

  test('a second blockers read that is still short fails the backlog read', () => {
    expect(() => readIssueBacklog(reader(() => ok(JSON.stringify([blockersPage(blockerIds.slice(0, 6))]))), tracker, 'main')).toThrow(
      /blockers of #2 were read short: 6 of 7/
    );
  });

  test('a second blockers read whose blocker has more labels than a page fails the backlog read', () => {
    const wide = {...issue(100), labels: {totalCount: PAGE.labels + 1, nodes: []}};
    const page = {data: {repository: {issue: {blockedBy: {totalCount: 1, nodes: [wide]}}}}};
    expect(() => readIssueBacklog(reader(() => ok(JSON.stringify([page]))), tracker, 'main')).toThrow(/more than a page of labels on #100/);
  });

  test('a rate limit on the second blockers read is a rate-limit infrastructure error', () => {
    expect(() => readIssueBacklog(reader(() => ({stdout: '', stderr: rateLimitStderr, exitCode: 1})), tracker, 'main')).toThrow(RateLimitError);
  });

  test('the second blockers query stays within the cost budget', () => {
    expect(graphqlCost(BLOCKERS_QUERY)).toBeLessThanOrEqual(QUERY_COST_BUDGET);
  });

  test('more labels than a page still fails the read', () => {
    const many = {...issue(2), labels: {totalCount: PAGE.labels + 1, nodes: [{name: 'ready-for-agent'}]}};
    expect(() => parseIssuesResponse(JSON.stringify([page([many])]))).toThrow(/more than a page of labels on #2/);
  });
});

describe('an issue closed by a commit', () => {
  const commit = {__typename: 'Commit', oid: 'abc123'};
  const closedByCommit = (labels = ['ready-for-agent']): TrackedIssue => issue(1, {state: 'CLOSED', closer: commit, labels});
  const dependent = (n: number): TrackedIssue => issue(n, {blockedBy: [closedByCommit()]});

  const reader = (compare: () => CommandResult, issues: TrackedIssue[], calls: string[] = []) => (cmd: string): CommandResult => {
    calls.push(cmd);
    if (cmd === VIEWER_COMMAND) return ok('loop\n');
    if (cmd === OPEN_PRS_COMMAND) return ok('[]');
    if (cmd === RATE_LIMIT_COMMAND) return ok(rateLimitJson);
    if (cmd === compareCommand('main', 'abc123')) return compare();
    return ok(JSON.stringify([page(issues)]));
  };

  test('an issue closed by a commit on the base branch is completed', () => {
    for (const status of ['behind', 'identical']) {
      const backlog = githubBacklog(reader(() => ok(`${status}\n`), [dependent(2), closedByCommit()]), config);
      expect(backlog.isCompleted('issue-1')).toBe(true);
      expect(backlog.next()).toBe('issue-2');
    }
  });

  test('an issue closed by a commit that is not on the base branch is closed, not completed', () => {
    const notFound = {stdout: '{"message":"Not Found"}', stderr: 'gh: Not Found (HTTP 404)', exitCode: 1};
    for (const answer of [ok('ahead\n'), ok('diverged\n'), notFound]) {
      const data = readIssueBacklog(reader(() => answer, [dependent(2)]), tracker, 'main');
      expect((data.features['issue-1'] as {status: string}).status).toBe('closed');
      expect(backlogReport(data, config).workable).toEqual([]);
    }
  });

  test('a compare that fails fails the backlog read instead of reading as not merged', () => {
    const failing = (stderr: string) => () => readIssueBacklog(reader(() => ({stdout: '', stderr, exitCode: 1}), [dependent(2)]), tracker, 'main');
    expect(failing('HTTP 500')).toThrow(/commit abc123 is on main: gh exited 1/);
    expect(failing(rateLimitStderr)).toThrow(RateLimitError);
  });

  test('a commit seen on the base branch is asked about once', () => {
    const calls: string[] = [];
    const backlog = githubBacklog(reader(() => ok('behind'), [dependent(2), dependent(3), closedByCommit()], calls), config);
    backlog.report();
    backlog.refresh();
    expect(calls.filter(c => c === compareCommand('main', 'abc123'))).toHaveLength(1);
  });

  test('the commit of an issue that is not work is not asked about', () => {
    const calls: string[] = [];
    readIssueBacklog(reader(() => ok('behind'), [closedByCommit([])], calls), tracker, 'main');
    expect(calls.filter(c => c.includes('/compare/'))).toEqual([]);
  });

  test('compares with the configured base branch, a slash in its name kept', () => {
    expect(compareCommand('release/next#1', 'abc123')).toContain("'repos/{owner}/{repo}/compare/release/next%231...abc123?per_page=1'");
  });

  test('both queries ask which commit closed an issue', () => {
    for (const query of [ISSUES_QUERY, BLOCKERS_QUERY]) expect(query).toContain('... on Commit { oid }');
  });
});

describe('closed issues that hold tickets', () => {
  const byHand = (n: number): IssueNode => issue(n, {state: 'CLOSED', closer: null});

  test('a completed issue that still carries a hand-back label does not hold its dependents', () => {
    for (const label of ['needs-human', 'owner-review', 'deferred']) {
      const merged = issue(1, {state: 'CLOSED', closer: mergedPr, labels: ['ready-for-agent', label]});
      const data = backlogFromIssues([issue(2, {blockedBy: [merged]})], tracker);
      expect(backlogReport(data, config).next).toBe('issue-2');
      expect(data.anomalies).toEqual([]);
    }
  });

  test('backlog names a closed issue that holds other tickets, with how many', () => {
    const data = backlogFromIssues(
      [issue(2, {blockedBy: [byHand(1)]}), issue(3, {blockedBy: [byHand(1)]}), issue(4, {blockedBy: [byHand(5)]})],
      tracker
    );
    expect(backlogReport(data, config).workable).toEqual([]);
    expect(data.anomalies).toEqual([
      '#1 is closed with no merge behind it, so it is not completed and holds 2 tickets',
      '#5 is closed with no merge behind it, so it is not completed and holds 1 ticket',
    ]);
  });

  test('a closed issue that holds nothing, or only finished tickets, is not named', () => {
    const finished = issue(2, {state: 'CLOSED', closer: mergedPr, blockedBy: [byHand(1)]});
    expect(backlogFromIssues([finished, byHand(3) as TrackedIssue], tracker).anomalies).toEqual([]);
  });
});

describe('a ticket whose pull request merged', () => {
  const ok = (stdout: string): CommandResult => ({stdout, stderr: '', exitCode: 0});
  const merged = (over: Record<string, unknown> = {}) => ({number: 40, author: {login: 'Loop'}, headRefName: 'feat/issue-3', body: '', mergedAt: '2026-01-02T00:00:00Z', ...over});

  function read(prs: unknown[] | 'fail', opts: {issues?: TrackedIssue[]; delivered?: TrackedIssue[]; reopened?: string} = {}) {
    const issues = opts.issues ?? [issue(3), issue(4)];
    return githubBacklog(cmd => {
      if (cmd === VIEWER_COMMAND) return ok('loop\n');
      if (cmd === OPEN_PRS_COMMAND) return ok('[]');
      if (cmd === mergedPrsCommand('main')) return prs === 'fail' ? {stdout: '', stderr: 'boom', exitCode: 1} : ok(JSON.stringify(prs));
      if (cmd === reopenedCommand(3)) return ok(opts.reopened ?? '');
      return ok(JSON.stringify([{data: {repository: {issues: {nodes: issues}, delivered: {nodes: opts.delivered ?? []}}}}]));
    }, config);
  }

  test('a ticket the engine closed after its pull request merged is completed', () => {
    const closed = issue(1, {state: 'CLOSED', labels: ['merged'], closer: null});
    const backlog = read([], {issues: [issue(2, {blockedBy: [closed]})], delivered: [closed]});
    expect(backlog.isCompleted('issue-1')).toBe(true);
    expect(backlog.next()).toBe('issue-2');
    expect(issueStatus(issue(1, {state: 'CLOSED', labels: ['ready-for-agent', 'merged']}), tracker)).toBe('completed');
    expect(ISSUES_QUERY).toContain('labels: ["merged"], states: [CLOSED]');
  });

  test('an open ticket named by a merged pull request of the loop is not picked, and backlog names it', () => {
    for (const pr of [merged(), merged({headRefName: 'fix/x', body: 'Text.\n\nCloses #3\n'})]) {
      const backlog = read([pr]);
      expect(backlog.next()).toBe('issue-4');
      expect(backlog.remaining()).toBe(1);
      expect(backlog.report().anomalies).toEqual([expect.stringContaining('#3 is open but PR #40')]);
    }
  });

  test('a handed back ticket whose pull request merged is named too', () => {
    const backlog = read([merged()], {issues: [issue(3, {labels: ['ready-for-agent', 'needs-human']})]});
    expect(backlog.report().anomalies).toEqual([expect.stringContaining('#3 is open')]);
  });

  test('a pull request of another account, or one that only mentions the ticket, holds nothing', () => {
    for (const pr of [merged({author: {login: 'someone'}}), merged({headRefName: 'feat/issue-31', body: 'Part of #3. Closes #33'})]) {
      const backlog = read([pr]);
      expect(backlog.next()).toBe('issue-3');
      expect(backlog.report().anomalies).toEqual([]);
    }
  });

  test('a ticket reopened after the merge is picked again; one reopened before it is not', () => {
    expect(read([merged()], {reopened: '2026-01-03T00:00:00Z\n'}).next()).toBe('issue-3');
    expect(read([merged()], {reopened: '2026-01-01T00:00:00Z\n'}).next()).toBe('issue-4');
  });

  test('an unreadable list of merged pull requests is reported', () => {
    expect(read('fail').report().anomalies).toEqual([expect.stringContaining('merged pull requests could not be read')]);
  });
});

describe('tracker.loop_logins', () => {
  const ok = (stdout: string): CommandResult => ({stdout, stderr: '', exitCode: 0});
  const openPr = (author: string) => ({number: 40, title: 'fix', author: {login: author}, closingIssuesReferences: [{number: 3}]});

  function read(author: string, loop_logins?: string[], viewer: CommandResult = ok('loop\n'), app: string | null = null) {
    return githubBacklog(cmd => {
      if (cmd === VIEWER_COMMAND) return viewer;
      if (cmd === OPEN_PRS_COMMAND) return ok(JSON.stringify([openPr(author)]));
      if (cmd === mergedPrsCommand('main')) return ok('[]');
      return ok(JSON.stringify([{data: {repository: {issues: {nodes: [issue(3), issue(4)]}}}}]));
    }, mergeConfig({tracker: {loop_logins}}), undefined, () => app);
  }

  test("a pull request opened by an account in tracker.loop_logins is the loop's own", () => {
    const backlog = read('Earlier', ['earlier']);
    expect(backlog.next()).toBe('issue-3');
    expect(backlog.report().held).toEqual([]);
    expect(backlog.report().anomalies).toEqual([]);
    const merged = {number: 41, author: 'earlier', branch: 'feat/issue-3', body: '', mergedAt: ''};
    expect(mergedPrNaming([merged], loopAccounts('loop', ['Earlier']), 3)?.number).toBe(41);
    const found = {number: 40, author: 'earlier', checks: 'success' as const, failing_checks: [], behind: false, conflicting: false};
    expect(openPrMove(found, false, loopAccounts('loop', ['Earlier']))).toEqual({move: 'finish', pr: 40});
  });

  test("a pull request of the configured app is the loop's own", () => {
    const noUser = {stdout: '', stderr: 'HTTP 403: Resource not accessible by integration', exitCode: 1};
    for (const viewer of [ok('loop\n'), noUser]) {
      const backlog = read('app/my-loop', undefined, viewer, 'app/my-loop');
      expect(backlog.next()).toBe('issue-3');
      expect(backlog.report()).toMatchObject({held: [], anomalies: []});
      expect(read('my-loop', undefined, viewer, 'app/my-loop').next()).toBe('issue-4');
    }
    expect(read('app/my-loop').next()).toBe('issue-4');
    const found = {number: 40, author: 'app/my-loop', checks: 'success' as const, failing_checks: [], behind: false, conflicting: false};
    expect(openPrMove(found, false, loopAccounts('', ['earlier'], 'app/my-loop'))).toEqual({move: 'finish', pr: 40});
  });

  test('a pull request opened by an account not listed still holds its ticket', () => {
    const backlog = read('someone', ['earlier']);
    expect(backlog.next()).toBe('issue-4');
    expect(backlog.report().held).toEqual([{id: 'issue-3', prs: [40], accounts: ['someone']}]);
    const found = {number: 40, author: 'someone', checks: 'success' as const, failing_checks: [], behind: false, conflicting: false};
    expect(openPrMove(found, false, loopAccounts('loop', ['earlier']))).toEqual({move: 'none'});
  });

  test("with no tracker.loop_logins only the current account's pull requests are the loop's own", () => {
    expect(read('loop').next()).toBe('issue-3');
    expect(read('earlier').next()).toBe('issue-4');
    expect(loopAccounts('loop')).toEqual(['loop']);
  });

  test('a listed account is not trusted while the current account cannot be read', () => {
    expect(loopAccounts('', ['earlier'])).toEqual([]);
    const backlog = read('someone', ['earlier'], {stdout: '', stderr: 'boom', exitCode: 1});
    expect(backlog.report().anomalies).toContainEqual(expect.stringContaining('open pull requests could not be read'));
  });

  test('backlog names the account of an outside pull request that holds a ticket', () => {
    const report = read('someone').report();
    expect(report.held[0]?.accounts).toEqual(['someone']);
    expect(report.anomalies).toEqual([expect.stringContaining('list it in tracker.loop_logins')]);
    expect(formatBacklogReport(report)).toContain('~ issue-3 waits on the owner: PR #40 from someone is open');
    expect(formatBacklogReport(report)).toContain('tracker.loop_logins');
  });
});

describe('reading the backlog keeps the body and the native links agreeing', () => {
  function upkept(issues: TrackedIssue[], known: Record<number, string>, native: Record<number, number[]> = {}) {
    const mutations: string[] = [];
    const logs: string[] = [];
    const run = (cmd: string): string => {
      const m = cmd.match(/-F number=(\d+)/);
      if (m) {
        const n = Number(m[1]);
        const found = issues.find(i => i.number === n);
        const id = known[n];
        return JSON.stringify({
          data: {repository: {issue: id ? {id, body: found?.body ?? '', blockedBy: {nodes: (native[n] ?? []).map(number => ({number}))}} : null}},
        });
      }
      if (cmd.includes('addBlockedBy')) mutations.push(cmd);
      return '{}';
    };
    const read = (cmd: string): CommandResult => {
      if (cmd === VIEWER_COMMAND) return ok('loop\n');
      if (cmd === OPEN_PRS_COMMAND || cmd === mergedPrsCommand('main')) return ok('[]');
      return ok(JSON.stringify([page(issues)]));
    };
    const data = readIssueBacklog(read, tracker, 'main', new Set(), {
      link: n => linkBlockers(githubTracker(run), n),
      log: line => logs.push(line),
    });
    return {data, mutations, logs};
  }

  test('reading the backlog links a body\'s Blocked by that is not linked natively', () => {
    const issues = [issue(5), issue(7, {body: '## Blocked by\n\n- #5\n'})];
    const {data, mutations, logs} = upkept(issues, {5: 'I5', 7: 'I7'});
    expect(mutations).toHaveLength(1);
    expect(mutations[0]).toContain("-f issue='I7' -f blocker='I5'");
    expect(logs).toEqual(['linked #5 as blocked-by of #7, as its body says']);
    expect(data.anomalies ?? []).toEqual([]);
    expect((data.features['issue-7'] as {depends_on?: string[]}).depends_on).toEqual(['issue-5']);
  });

  test('a link that already exists is not made again', () => {
    const issues = [issue(5), issue(7, {body: '## Blocked by\n- #5', blockedBy: [issue(5)]})];
    const {mutations, logs} = upkept(issues, {5: 'I5', 7: 'I7'});
    expect(mutations).toEqual([]);
    expect(logs).toEqual([]);
  });

  test('a Blocked by naming a missing issue is reported and not linked', () => {
    const issues = [issue(7, {body: '## Blocked by\n- #999'})];
    const {data, mutations, logs} = upkept(issues, {7: 'I7'});
    expect(mutations).toEqual([]);
    expect(logs).toEqual([]);
    expect(data.anomalies).toContain('#7 lists #999 under Blocked by but that issue does not exist, so it is not linked');
  });

  test('a link that fails is reported and the backlog is still read', () => {
    const data = readIssueBacklog(
      cmd => (cmd === VIEWER_COMMAND ? ok('loop\n') : cmd === OPEN_PRS_COMMAND || cmd === mergedPrsCommand('main') ? ok('[]') : ok(JSON.stringify([page([issue(5), issue(7, {body: '## Blocked by\n- #5'})])]))),
      tracker,
      'main',
      new Set(),
      {
        link: () => {
          throw new Error('no permission');
        },
        log: () => {},
      },
    );
    expect(data.anomalies).toContain('#7 lists blockers that could not be linked: no permission');
  });
});
