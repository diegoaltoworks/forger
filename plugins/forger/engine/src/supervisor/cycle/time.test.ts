import {describe, expect, test} from 'bun:test';

import type {IterationRecord} from '../measure';
import {buildReport, formatReport, type ReportInputs} from '../supervisor';
import {computeCycleTime, formatCycleTime, type CycleInputs} from './time';

const run = (iteration: number, elapsedSeconds: number, more: Partial<IterationRecord> = {}): IterationRecord =>
  ({iteration, ticket: `issue-${iteration}`, elapsedSeconds, cause: 'ok', status: 'completed', startedAt: '2026-01-02T00:00:00.000Z', ...more});

const cycle = (more: Partial<CycleInputs>) =>
  computeCycleTime({iterations: [], commands: {}, period: {since: null, source: 'none'}, repeatedMinSeconds: 30, ...more});

const check = (seconds: number, command = 'bun test', dir = 'app') => ({command, dir, exit: 0, output: '', seconds});

describe('cycle time', () => {
  test('report gives the median and upper-quartile run length and the median of each phase', () => {
    const c = cycle({iterations: [
      run(1, 100, {phases: {build: 50, verify: 10}}),
      run(2, 200, {phases: {build: 70}}),
      run(3, 300, {phases: {build: 90, verify: 30}}),
      run(4, 400),
      run(5, 500),
    ]});
    expect(c.run_seconds).toEqual({median: 300, upper_quartile: 400});
    expect(c.phase_median_seconds).toEqual({build: 70, verify: 20});
  });

  test('report gives the share of runs that ended at their deadline', () => {
    const c = cycle({iterations: [run(1, 1, {atDeadline: true}), run(2, 1, {cause: 'timeout'}), run(3, 1), run(4, 1)]});
    expect(c.at_deadline_share).toBe(0.5);
    expect(formatCycleTime(c)).toContain('- ended at the deadline: 50%');
  });

  test('a command that ran twice in one run is a repeated check with its extra seconds', () => {
    const c = cycle({iterations: [run(1, 600)], commands: {1: [check(100), check(80, 'bun  test'), check(90, 'bun test', 'other')]}});
    expect(c.repeated_checks).toEqual([{iteration: 1, ticket: 'issue-1', command: 'bun test', dir: 'app', times: 2, extra_seconds: 80}]);
    expect(formatCycleTime(c).at(-1)).toBe('- repeated check: `bun test` in app ran 2 times in run 1 (issue-1), 80s beyond the first');
  });

  test('the same command in two different runs is not a repeated check', () => {
    const c = cycle({iterations: [run(1, 600), run(2, 600)], commands: {1: [check(100)], 2: [check(100)]}});
    expect(c.repeated_checks).toEqual([]);
  });

  test('a command shorter than the configured seconds is not reported', () => {
    const inputs = {iterations: [run(1, 600)], commands: {1: [check(30), check(30)]}};
    expect(cycle(inputs).repeated_checks).toEqual([]);
    expect(cycle({...inputs, repeatedMinSeconds: 5}).repeated_checks).toHaveLength(1);
  });

  test('only the runs started in the period count', () => {
    const c = cycle({
      iterations: [run(1, 100, {startedAt: '2026-01-01T00:00:00.000Z'}), run(2, 300)],
      commands: {1: [check(100), check(100)]},
      period: {since: '2026-01-01T12:00:00.000Z', source: 'flag'},
    });
    expect(c.runs).toBe(1);
    expect(c.run_seconds.median).toBe(300);
    expect(c.repeated_checks).toEqual([]);
  });

  test('report with no run in the period prints the section with no numbers and no error', () => {
    const empty = cycle({});
    const report = buildReport({
      status: {runner: {alive: false}, declined: [], next_pick: null, current_ticket: null},
      plan: {action: 'start', reason: '', anomalies: [], blockers: []},
      branch: 'main',
      baseBranch: 'main',
      cycleTime: empty,
    } as unknown as ReportInputs);
    expect(report.cycle_time).toEqual({runs: 0, run_seconds: {median: null, upper_quartile: null}, phase_median_seconds: {}, at_deadline_share: null, repeated_checks: []});
    expect(formatReport(report).split('**Cycle time**\n')[1]).toBe('- no run in the period');
  });
});
