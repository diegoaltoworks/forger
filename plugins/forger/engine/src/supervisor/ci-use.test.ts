import {describe, expect, test} from 'bun:test';

import {computeCiUse} from './ci-use';
import type {CiRun} from './measure';
import {buildReport, formatReport, type ReportInputs} from './supervisor';

const run = (headBranch: string, headSha: string, event = 'pull_request', createdAt = '2026-01-02T00:00:00Z'): CiRun => ({headBranch, headSha, event, createdAt});
const ALL = {since: null, source: 'none' as const};

const inputs: ReportInputs = {
  status: {current_ticket: null, runner: {alive: false}, declined: [], next_pick: null} as unknown as ReportInputs['status'],
  plan: {action: 'nothing_to_do', reason: '', anomalies: [], blockers: [], lease: null},
  branch: 'main',
  baseBranch: 'main',
};

describe('pushes and CI runs', () => {
  test('the report lists pushes and CI runs per ticket', () => {
    const ciUse = computeCiUse(
      [
        run('feat/issue-1', 'a'),
        run('feat/issue-2', 'b'),
        run('feat/issue-2', 'b'),
        run('feat/issue-2', 'c'),
        run('feat/issue-2', 'c', 'push'),
        run('main', 'd', 'push'),
        run('feat/issue-1', 'e', 'workflow_dispatch'),
      ],
      ALL,
      500
    );
    const report = buildReport({...inputs, ciUse, ticketLabel: t => `<${t}>`});
    expect(report.ci_use?.tickets).toEqual([
      {ticket: '<issue-2>', pushes: 2, ci_runs: 4},
      {ticket: '<issue-1>', pushes: 1, ci_runs: 1},
    ]);
    expect(formatReport(report)).toContain('- <issue-2>: 2 push(es) that started CI, 4 run(s)\n- <issue-1>: 1 push(es) that started CI, 1 run(s)');
  });

  test('a ticket with a run in the period is counted over every run read', () => {
    const runs = [run('feat/issue-1', 'a', 'pull_request', '2026-01-01T00:00:00Z'), run('feat/issue-1', 'b', 'pull_request', '2026-01-03T00:00:00Z'), run('feat/issue-2', 'c', 'pull_request', '2026-01-01T00:00:00Z')];
    expect(computeCiUse(runs, {since: '2026-01-02T00:00:00Z', source: 'flag'}, 500).tickets).toEqual([{ticket: 'issue-1', pushes: 2, ci_runs: 2}]);
  });

  test('a run list cut at the limit is said, and an unreadable one is unknown rather than none', () => {
    const cut = computeCiUse([run('feat/issue-1', 'a')], ALL, 1);
    expect(formatReport(buildReport({...inputs, ciUse: cut}))).toContain('undercounted');
    expect(formatReport(buildReport({...inputs, ciUse: null}))).toContain('unknown: the CI runs could not be read');
  });
});
