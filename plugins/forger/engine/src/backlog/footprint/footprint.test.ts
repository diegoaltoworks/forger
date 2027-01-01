import {describe, expect, test} from 'bun:test';

import {buildReport, formatReport} from '../../supervisor';
import {scheduleShares} from './footprint';

describe('schedule decisions in the report', () => {
  const at = (day: string, reason: string) => ({at: `2026-01-${day}T00:00:00.000Z`, reason});

  test('the report counts the schedule decisions by reason', () => {
    const decisions = [at('01', 'same-path'), at('03', 'disjoint'), at('04', 'unknown-footprint'), at('05', 'unknown-footprint'), at('06', 'unknown-footprint')];
    const scheduling = scheduleShares(decisions, '2026-01-02T00:00:00.000Z');
    expect(scheduling).toEqual({decisions: 4, by_reason: {disjoint: {count: 1, share: 0.25}, 'unknown-footprint': {count: 3, share: 0.75}}});
    const status = {runner: {pid: null, alive: false, spendLimit: 'none' as const}, status: 'ready', halted: false, declined: [], next_pick: null, current_ticket: null};
    const plan = {action: 'nothing_to_do' as const, reason: '', blockers: [], anomalies: []};
    const report = buildReport({status: status as never, plan: plan as never, branch: 'main', baseBranch: 'main', scheduling});
    expect(formatReport(report)).toContain('**Scheduling decisions**\n- unknown-footprint: 75% (3 of 4)\n- disjoint: 25% (1 of 4)');
  });

  test('a period with no decision says none', () => {
    expect(scheduleShares([], null)).toEqual({decisions: 0, by_reason: {}});
  });
});
