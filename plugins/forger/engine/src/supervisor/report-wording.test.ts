/** How the supervisor words and orders what it reports. */

import {describe, expect, test} from 'bun:test';

import {computeCycleTime} from './cycle/time';
import {computeMeasures, formatMeasures} from './measure';
import {formatMultiReport, type MultiReport} from './multi';
import {formatCandidates} from './opinions/demotion';
import {readVersions, writePins, checkVersions, type FilePort} from './release/files';
import {isBump} from './release/plan';
import {formatRework} from './rework';
import {formatReport} from './supervisor';
import {deskIssues, deskReviewPrs, proposedAdrs, recommendationFrom, untriagedIssues} from './waiting';

const files = (held: Record<string, string>): FilePort => ({read: path => held[path] ?? null, write: () => {}});

describe('release files', () => {
  test('a file that is not JSON holds no version', () => {
    expect(() => readVersions([{path: 'p.json', key: 'version'}], files({'p.json': '{broken'}))).toThrow('p.json holds no string at "version"');
  });

  test('a pinned file that is missing is listed by the check and refused by the write', () => {
    expect(checkVersions([], 'CHANGELOG.md', '1.0.0', files({}), ['README.md'])).toContain('README.md does not exist');
    expect(() => writePins(['README.md'], '1.0.0', '1.0.1', files({}))).toThrow('README.md does not exist');
  });

  test('only patch, minor and major are bumps', () => {
    expect(['patch', 'minor', 'major', 'huge'].map(isBump)).toEqual([true, true, true, false]);
  });
});

describe('report lines', () => {
  const report = {period: {since: null}, merged: [], in_progress: [{ticket: 't1', branch: ''}], declined: [{ticket: 't2', reason: 'too large'}], recovered: [], handed_over: [{ticket: 't3', pr: 4, criteria: ['c1', 'c2']}], next: [], waiting_on_owner: [], flaky_gates: [], process_changes: null, measures: null, cycle_time: null};

  test('a ticket in progress with no branch reads as detached', () => {
    expect(formatReport(report as unknown as Parameters<typeof formatReport>[0])).toContain('t1 on branch `detached`');
  });

  test('the report over many repositories names the repository on every line', () => {
    const of = <T>(items: T[]) => items.map(i => ({repo: 'r', ...i}));
    const many = {repos: ['r'], unreadable: [], merged: [], in_progress: of(report.in_progress), declined: of(report.declined), recovered: [{repo: 'r', item: 'a halt'}], handed_over: of(report.handed_over), next: [], waiting_on_owner: [], flaky_gates: [], process_changes: null, measures: null, cycle_time: null};
    const text = formatMultiReport(many as unknown as MultiReport);
    expect(text).toContain('[r] t1 on branch `detached`');
    expect(text).toContain('[r] t2 (too large)');
    expect(text).toContain('[r] a halt');
    expect(text).toContain('[r] t3 (PR #4): c1, c2');
  });

  test('a rework pair names the original and the later pull request', () => {
    const measures = {window: 5, reworked: 1, merged: 2, rework_rate: 0.5, pairs: [{original: 1, later: 2, reason: 'reverted'}], escaped_defects: [], defective: 0, escaped_defect_rate: 0, pick_mismatches: []};
    expect(formatRework(measures as unknown as Parameters<typeof formatRework>[0])[0]).toContain('#1<-#2 reverted');
  });

  test('a demotion candidate is listed with its reason and proposal', () => {
    const candidate = {opinion: 'a.one', rung: 'check' as const, merged: 9, min_merged: 5, tickets_failed: 0, ended_fixed: 0, ended_waived: 0, candidate: true, reason: 'never-failed' as const, proposal: 'note' as const};
    expect(formatCandidates([candidate])).toContain('never-failed; propose note');
  });

  test('a windowed measure counts only the scheduling decisions of its window and names the conflicting pairs', () => {
    const run = (iteration: number, ticket: string, status: string, startedAt: string) => ({iteration, ticket, status, startedAt, elapsedSeconds: 100, cause: 'ok' as const, parallelism: 2});
    const decision = (at: string) => ({at, verdict: 'serial', reason: 'overlap'});
    const measures = computeMeasures({
      iterations: [run(1, 'one', 'conflict', '2026-01-02T00:00:00Z'), run(2, 'two', 'completed', '2026-01-02T00:00:10Z')],
      budgets: [],
      events: [],
      ciRuns: [],
      last: 2,
      schedule: [decision('2026-01-01T00:00:00Z'), decision('2026-01-03T00:00:00Z')],
    } as unknown as Parameters<typeof computeMeasures>[0]);
    expect(measures.parallel.verdicts.serial).toBe(1);
    expect(formatMeasures(measures)).toContain('pairs one+two');
  });

  test('repeated checks are listed by the time they cost, then by run', () => {
    const run = (iteration: number) => ({iteration, ticket: `t${iteration}`, elapsedSeconds: 100, cause: 'ok' as const, status: 'completed'});
    const check = (seconds: number) => ({command: 'bun test', dir: 'a', exit: 0, output: '', seconds});
    const cycle = computeCycleTime({iterations: [run(1), run(2), run(3)], commands: {1: [check(20), check(20)], 2: [check(90), check(90)], 3: [check(20), check(20)]}, repeatedMinSeconds: 1, period: {since: null}} as unknown as Parameters<typeof computeCycleTime>[0]);
    expect(cycle.repeated_checks.map(r => r.iteration)).toEqual([2, 1, 3]);
  });
});

describe('what waits on the owner', () => {
  test('a recommendation heading with nothing under it makes no recommendation', () => {
    expect(recommendationFrom('## Recommendation\n\n## Next')).toBeNull();
  });

  test('issues, pull requests and proposed decisions are listed in order', () => {
    const issue = (number: number) => ({number, title: 't', labels: ['needs-info'], body: ''});
    expect(deskIssues([issue(9), issue(3)], new Map(), () => [], false).map(i => i.question)).toEqual(['#3 t is needs-info', '#9 t is needs-info']);
    const pr = (number: number) => ({number, title: 't', url: `u/${number}`});
    expect(deskReviewPrs([pr(9), pr(3)], false).map(i => i.evidence[0])).toEqual(['u/3', 'u/9']);
    const bare = (number: number) => ({number, title: 't', labels: []});
    expect(untriagedIssues([bare(9), bare(3)], () => []).map(i => i.question)).toEqual(['#3 t is untriaged', '#9 t is untriaged']);
    const adr = (name: string) => ({name, text: '# Title\n\nStatus: Proposed\n\nWhy it matters.\n'});
    expect(proposedAdrs([adr('0002-b.md'), adr('0001-a.md')]).map(i => i.question.split(' is ')[0])).toEqual(['ADR 0001-a', 'ADR 0002-b']);
  });
});
