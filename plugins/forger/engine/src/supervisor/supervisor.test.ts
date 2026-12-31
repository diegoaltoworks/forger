import {readFileSync} from 'fs';
import {join} from 'path';
import {describe, expect, test} from 'bun:test';

import type {Measures} from './measure';
import {jiraClosingTicket, jiraTicketLabel} from '../tracker';
import {picksToPrs} from './rework';
import {supervisorScopeAnomaly} from './process';
import {APPROVAL_POLICY, APPROVAL_ROLES, approvalFor, buildReport, formatReport, orient} from './supervisor';
import {buildStatus, conflictHalt, signalStop, terminalEvent} from '../loop';
import {defaultState} from '../loop';

function status(over: {alive?: boolean; pid?: number | null; halted?: boolean; remaining?: number; ticket?: string | null; done?: string[]} = {}) {
  const state = {...defaultState(), in_flight: over.ticket ? [{ticket: over.ticket, pid: null, session_id: 's', snapshot: null, started_at: ''}] : [], completed_tasks: over.done ?? []};
  return buildStatus({
    state,
    isAlive: () => false,
    runnerPid: over.pid === undefined ? (over.alive ? 42 : null) : over.pid,
    runnerAlive: over.alive ?? false,
    halted: over.halted ?? false,
    remaining: over.remaining ?? 3,
    workable: 1,
    next: 'next-one',
    maxStallIterations: 5,
    maxConsecutiveFailures: 3,
    spendLimit: 'none' as const,
  });
}

const base = {branch: 'main', baseBranch: 'main', haltReason: null};

describe('orient', () => {
  test('a live runner is attached to, never doubled', () => {
    expect(orient({...base, status: status({alive: true})}).action).toBe('attach');
  });
  test('dependencies the text and the tracker disagree on are anomalies', () => {
    const plan = orient({...base, status: status(), backlogAnomalies: ['#82 lists #81 under Blocked by but it is not linked as blocked-by']});
    expect(plan.anomalies).toEqual(['#82 lists #81 under Blocked by but it is not linked as blocked-by']);
  });
  test('orient reports remote_unreachable with the URL and git\'s error when ls-remote fails', () => {
    const remote = {url: 'ssh://github.com/acme/app.git', error: 'ERROR: Repository not found.'};
    const plan = orient({...base, status: status(), remote});
    expect(plan.anomalies).toHaveLength(1);
    expect(plan.anomalies[0]).toContain('remote_unreachable');
    expect(plan.anomalies[0]).toContain('ssh://github.com/acme/app.git');
    expect(plan.anomalies[0]).toContain('ERROR: Repository not found.');
    expect(plan.anomalies[0]).toContain('~/.ssh/config');
    expect(plan.action).toBe('nothing_to_do');
  });
  test('orient reports no anomaly when ls-remote succeeds', () => {
    const plan = orient({...base, status: status(), remote: null});
    expect(plan.anomalies).toEqual([]);
    expect(plan.action).toBe('start');
  });
  test('no runner and work left starts one', () => {
    expect(orient({...base, status: status()}).action).toBe('start');
  });
  test('a live lease held elsewhere is the reason not to start', () => {
    const lease = {state: 'live_elsewhere', holder: 'desk:9:aa', host: 'desk', expires_at: '2026-01-01T00:25:00.000Z'} as const;
    const plan = orient({...base, status: status(), lease});
    expect(plan.action).toBe('nothing_to_do');
    expect(plan.lease).toEqual(lease);
    expect(plan.reason).toContain('desk');
    expect(plan.reason).toContain('2026-01-01T00:25:00.000Z');
  });
  test('a stale local lease is an anomaly and the loop still starts', () => {
    const lease = {state: 'stale_local', holder: 'me:9:aa', host: 'me', expires_at: '2026-01-01T00:25:00.000Z'} as const;
    const plan = orient({...base, status: status(), lease});
    expect(plan.action).toBe('start');
    expect(plan.anomalies.join('\n')).toContain('me:9:aa');
  });
  test('orient says an engine was stopped by a signal with no halt, and that it can be started again', () => {
    const events = [terminalEvent('picked', 1, 'issue-1', null), terminalEvent('stopped', 1, null, 'SIGTERM')];
    const plan = orient({...base, status: status(), stopped: signalStop(events)});
    expect(plan.action).toBe('start');
    expect(plan.reason).toContain('stopped by SIGTERM, with no halt');
    expect(plan.reason).toContain('start it again with `run --continuous --detach`');
  });
  test('a signal stop is over once the engine picks or ends a run again', () => {
    const stopped = terminalEvent('stopped', 1, null, 'SIGINT');
    expect(signalStop([stopped, terminalEvent('worker_denied', 1, null, 'x')])).toEqual(stopped);
    expect(signalStop([stopped, terminalEvent('picked', 2, 'issue-2', null)])).toBe(null);
    expect(signalStop([stopped, terminalEvent('completed', 1, null, null)])).toBe(null);
  });
  test('an empty backlog is nothing to do', () => {
    expect(orient({...base, status: status({remaining: 0})}).action).toBe('nothing_to_do');
  });
  test('tickets left but none workable is nothing to do, with the blockers', () => {
    const blocked = {...status({remaining: 1}), workable: 0};
    const plan = orient({...base, status: blocked, blockers: ['issue-150 blocked by issue-156 (needs_human)']});
    expect(plan.action).toBe('nothing_to_do');
    expect(plan.blockers).toEqual(['issue-150 blocked by issue-156 (needs_human)']);
    const report = buildReport({status: blocked, plan, branch: 'main', baseBranch: 'main'});
    expect(report.waiting_on_owner.map(w => w.question)).toEqual(['Nothing is workable: issue-150 blocked by issue-156 (needs_human)']);
  });
  test('a halt wins over a live runner and quotes its reason', () => {
    const p = orient({...base, status: status({alive: true, halted: true}), haltReason: ' cut off before merge\n'});
    expect(p.action).toBe('surface_halt');
    expect(p.reason).toBe('cut off before merge');
  });
  test('a missing loop label is an anomaly', () => {
    const p = orient({...base, status: status(), missingLabels: ['needs-info']});
    expect(p.anomalies.join(' ')).toContain('needs-info');
    expect(orient({...base, status: status(), missingLabels: []}).anomalies).toEqual([]);
  });
  test('a base branch that does not require forger/verify is an anomaly; unknown is not', () => {
    const p = orient({...base, status: status(), requiresVerify: false});
    expect(p.anomalies.join(' ')).toContain('does not require the forger/verify check');
    expect(orient({...base, status: status(), requiresVerify: true}).anomalies).toEqual([]);
    expect(orient({...base, status: status(), requiresVerify: null}).anomalies).toEqual([]);
  });
  test('a behind base branch is an anomaly with no engine alive, not with one', () => {
    const baseSync = {behind: 4, clean: true, onBase: true, changed: []};
    expect(orient({...base, status: status(), baseSync}).anomalies.join(' ')).toContain('behind origin/main');
    expect(orient({...base, status: status({alive: true}), baseSync}).anomalies).toEqual([]);
  });
  test('orient reports a checkout with uncommitted changes when no engine is alive', () => {
    const baseSync = {behind: 0, clean: false, onBase: true, changed: ['plugins/forger/engine/src/a.ts']};
    const text = orient({...base, status: status(), baseSync}).anomalies.join(' ');
    expect(text).toContain('plugins/forger/engine/src/a.ts');
    expect(text).toContain('leaves such a checkout as it is');
    expect(orient({...base, status: status({alive: true}), baseSync}).anomalies).toEqual([]);
  });
  test('orient does not say run brings the checkout up to date when it has uncommitted changes', () => {
    const baseSync = {behind: 4, clean: false, onBase: true, changed: ['a.ts']};
    const text = orient({...base, status: status(), baseSync}).anomalies.join(' ');
    expect(text).toContain('behind origin/main');
    expect(text).not.toContain('fast-forwards');
    expect(text).toContain('does not bring it up to date');
  });
  test('a dead runner off the base branch is an anomaly', () => {
    const p = orient({...base, branch: 'feat/x', status: status({pid: 9})});
    expect(p.anomalies.length).toBe(2);
  });
  test('a live runner on a feature branch is normal', () => {
    expect(orient({...base, branch: 'feat/x', status: status({alive: true})}).anomalies).toEqual([]);
  });
});

describe('approval policy', () => {
  test('the approval table answers alone and report for file_structure_tickets', () => {
    expect(approvalFor('file_structure_tickets')).toBe('alone_and_report');
  });

  test('matches the table: runner alone, halt owner, budget never', () => {
    expect(approvalFor('start_runner')).toBe('alone');
    expect(approvalFor('open_pr_for_pushed_branch')).toBe('alone_and_report');
    expect(approvalFor('clear_halt')).toBe('owner');
    expect(approvalFor('resume_after_known_recovery')).toBe('alone_and_report');
    expect(approvalFor('file_critique_tickets')).toBe('alone_and_report');
    expect(approvalFor('raise_budget')).toBe('never');
    expect(approvalFor('ui_approve')).toBe('owner');
  });
  test('an unlisted action needs the owner', () => {
    expect(approvalFor('something_new')).toBe('owner');
    expect(approvalFor('constructor')).toBe('owner');
  });
  test('principles, the approval table and blocking checks are owner-only', () => {
    for (const a of ['change_principle', 'change_approval_table', 'change_blocking_check'] as const) {
      expect(APPROVAL_POLICY[a]).toBe('owner');
    }
  });
});

describe('approval policy by role', () => {
  const actions = Object.keys(APPROVAL_POLICY);
  const supervisorAlone = ['start_runner', 'restart_dead_runner', 'merge_green_ticket_pr', 'resume_after_known_recovery'];

  test('the supervisor may alone start an engine and restart one that died without a halt', () => {
    expect(approvalFor('start_runner', 'supervisor')).toBe('alone');
    expect(approvalFor('restart_dead_runner', 'supervisor')).toBe('alone');
    expect(approvalFor('restart_dead_runner', 'manager')).toBe('alone');
  });

  test('the supervisor may resume after a known-recovery halt and must report it', () => {
    expect(approvalFor('resume_after_known_recovery', 'supervisor')).toBe('alone_and_report');
  });

  test("the supervisor never records the owner's approval", () => {
    expect(approvalFor('record_owner_approval')).toBe('alone_and_report');
    expect(approvalFor('record_owner_approval', 'supervisor')).toBe('never');
  });

  test('the manager may alone start the supervisor, and the supervisor never starts one', () => {
    expect(approvalFor('start_supervisor')).toBe('alone');
    expect(approvalFor('start_supervisor', 'supervisor')).toBe('never');
  });

  test('every other action the manager may do alone needs the owner when the supervisor asks', () => {
    const others = actions.filter(a => !supervisorAlone.includes(a) && a !== 'start_supervisor' && approvalFor(a) !== 'never' && a !== 'record_owner_approval');
    expect(others.some(a => approvalFor(a).startsWith('alone'))).toBe(true);
    for (const a of others) expect([a, approvalFor(a, 'supervisor')]).toEqual([a, 'owner']);
  });

  test('raising the run budget is never, for both roles', () => {
    for (const role of APPROVAL_ROLES) expect(approvalFor('raise_budget', role)).toBe('never');
  });

  test('an action the table does not list needs the owner, for both roles', () => {
    for (const role of APPROVAL_ROLES) {
      expect(approvalFor('something_new', role)).toBe('owner');
      expect(approvalFor('constructor', role)).toBe('owner');
    }
  });

  test('the approval table in the supervising guide matches the table in the engine', () => {
    const guide = readFileSync(join(import.meta.dir, '../../../../../docs/04-managing-the-loop.md'), 'utf-8');
    const rows = (guide.split('## Approval reference')[1] ?? '')
      .split('\n')
      .filter(line => line.startsWith('|'))
      .map(line => line.split('|').slice(1, -1).map(cell => cell.trim().replaceAll('`', '')));
    const [header, , ...body] = rows;
    expect(header).toEqual(['Action', 'Name', 'Manager', 'Supervisor']);
    const documented = body.flatMap(([, names, manager, supervisor]) => names?.split(', ').map(name => [name, manager, supervisor]));
    const encoded = actions.map(a => [a, approvalFor(a, 'manager'), approvalFor(a, 'supervisor')]);
    expect(documented.sort()).toEqual(encoded.sort());
  });
});

describe('report recoveries', () => {
  test('lists recovered halts and recommends by halt kind', () => {
    const halted = {...status({alive: false, ticket: null, done: []}), halted: true};
    const plan = orient({...base, status: halted, haltReason: 'x'});
    const r = buildReport({status: halted, plan, branch: 'main', baseBranch: 'main', haltKind: 'timed_out', recovered: ['t1: PR #2 verified after the merge: pass']});
    expect(r.recovered).toEqual(['t1: PR #2 verified after the merge: pass']);
    expect(r.waiting_on_owner[0]?.recommendation).toContain('pushed a branch');
    expect(formatReport(r)).toContain('**Recovered by the engine**');
  });
});

describe('report on a conflict stop', () => {
  test('the report shows a conflict\'s options and the decide line to answer it', () => {
    const c = {constraint: 'the footer must fit', measured: '18 px of overflow', options: [{text: 'A - shrink', tradeoff: 'smaller type'}, {text: 'B - wrap', tradeoff: 'taller footer'}], recommend: 'B'};
    const reason = conflictHalt(344, c);
    const s = status({halted: true});
    const r = buildReport({status: s, plan: orient({...base, status: s, haltReason: reason}), branch: 'main', baseBranch: 'main'});
    const text = formatReport(r);
    expect(text).toContain('1. A - shrink (trade-off: smaller type)');
    expect(text).toContain('2. B - wrap (trade-off: taller footer)');
    expect(text).toContain('Recommendation: B');
    expect(r.waiting_on_owner[0]?.recommendation).toBe('decide 344 "<choice>"');
  });
});

describe('report', () => {
  test('in progress carries the real branch only while a runner works', () => {
    const live = status({alive: true, ticket: 't1', done: ['t0']});
    const r = buildReport({status: live, plan: orient({...base, branch: 'feat/t1', status: live}), branch: 'feat/t1', baseBranch: 'main', merged: ['#1 t0']});
    expect(r.merged).toEqual(['#1 t0']);
    expect(r.in_progress).toEqual([{ticket: 't1', branch: 'feat/t1'}]);
    expect(r.next).toEqual(['next-one']);
    expect(r.waiting_on_owner).toEqual([]);
  });
  test('every owner item has a recommendation and a reason', () => {
    const s = status({halted: true});
    const r = buildReport({status: s, plan: orient({...base, status: s, haltReason: 'x'}), branch: 'main', baseBranch: 'main'});
    expect(r.waiting_on_owner.length).toBe(1);
    for (const o of r.waiting_on_owner) {
      expect(o.recommendation).not.toBe('');
      expect(o.because).not.toBe('');
    }
  });
  test('the text has the four sections', () => {
    const s = status();
    const text = formatReport(buildReport({status: s, plan: orient({...base, status: s}), branch: 'main', baseBranch: 'main'}));
    for (const h of ['**Merged**', '**In progress**', '**Next**', '**Waiting on you**']) expect(text).toContain(h);
  });
  test('handed-over tickets are listed with the criteria at fault', () => {
    const s = status();
    const handed = [{ticket: 'issue-9', pr: 3, rounds: 2, open: [{criterion: 'c2', verdict: 'cannot_tell' as const}], reword: []}];
    const r = buildReport({status: s, plan: orient({...base, status: s}), branch: 'main', baseBranch: 'main', handedOver: handed});
    expect(r.handed_over).toEqual([{ticket: 'issue-9', pr: 3, criteria: ['c2 cannot_tell']}]);
    expect(formatReport(r)).toContain('issue-9 (PR #3): c2 cannot_tell');
  });
  test('the measures section appears only when measures are given', () => {
    const s = status();
    const input = {status: s, plan: orient({...base, status: s}), branch: 'main', baseBranch: 'main'};
    expect(buildReport(input).measures).toBeNull();
    expect(formatReport(buildReport(input))).not.toContain('**Measures**');
    const m = {tickets: [], owner_interventions: {total: 0, by_event: {}}, interventions_unknown: null, change_rework: null} as unknown as Measures;
    const r = buildReport({...input, measures: m});
    expect(r.measures?.owner_interventions.total).toBe(0);
    expect(formatReport(r)).toContain('**Measures**');
  });
});

describe('report flaky gates', () => {
  test('report lists the flaky gates of the run', () => {
    const plan = orient({...base, status: status()});
    const r = buildReport({status: status(), plan, branch: 'main', baseBranch: 'main', flakyGates: ['PR #5: test (clock > reads the wall clock)']});
    expect(r.flaky_gates).toEqual(['PR #5: test (clock > reads the wall clock)']);
    expect(formatReport(r)).toContain('**Flaky gates**\n- PR #5: test (clock > reads the wall clock)');
  });
});

describe('the process changes section', () => {
  const plan = orient({...base, status: status()});
  test('the report lists the process changes in their own section, oldest first, and leaves the section out when there are none to read', () => {
    const changes = [
      {commit: 'a'.repeat(40), pr: 3, subject: 'feat: first (#3)'},
      {commit: 'b'.repeat(40), pr: null, subject: 'second'},
    ];
    const r = buildReport({status: status(), plan, branch: 'main', baseBranch: 'main', processChanges: {since: 'c'.repeat(40), changes}});
    expect(r.process_changes?.changes).toEqual(changes);
    const text = formatReport(r);
    expect(text).toContain('**Process changes since the last comparison**\n- #3 feat: first (#3)\n- bbbbbbbb second');
    const none = buildReport({status: status(), plan, branch: 'main', baseBranch: 'main'});
    expect(none.process_changes).toBeNull();
    expect(formatReport(none)).not.toContain('Process changes');
    const empty = formatReport(buildReport({status: status(), plan, branch: 'main', baseBranch: 'main', processChanges: {since: 'c', changes: []}}));
    expect(empty).toContain('**Process changes since the last comparison**\n- none');
  });
});

describe('over a Jira tracker', () => {
  const jira = {site: 'https://example.atlassian.net/', project: 'ABC'};
  test('report over a Jira tracker shows a ticket by its key and its address', () => {
    const plan = orient({...base, status: status({remaining: 1})});
    const r = buildReport({status: {...status({remaining: 1}), next_pick: 'issue-7', declined: [{ticket: 'issue-3', reason: 'too-large'}]}, plan, branch: 'main', baseBranch: 'main', ticketLabel: t => jiraTicketLabel(jira, t)});
    const text = formatReport(r);
    expect(text).toContain('ABC-7 (https://example.atlassian.net/browse/ABC-7)');
    expect(text).toContain('ABC-3 (https://example.atlassian.net/browse/ABC-3) (too-large)');
    expect(formatReport(buildReport({status: {...status({remaining: 1}), next_pick: 'issue-7'}, plan, branch: 'main', baseBranch: 'main'}))).toContain('- issue-7');
  });

  test('measure over a Jira tracker finds a ticket\'s pull request by the key in its title', () => {
    const closes = jiraClosingTicket(jira, {title: 'ABC-12: the thing'});
    expect(closes).toBe(12);
    expect(jiraClosingTicket(jira, {title: 'feat: no key'})).toBeNull();
    const pr = {number: 40, order: 0, title: 'ABC-12: the thing', body: '', closes, ranges: [], replaced: []};
    expect(picksToPrs([{iteration: 1, ticket: 'issue-12'}], [{iteration: 1, ticket: 'issue-12'}], [pr])).toEqual([{ticket: 'issue-12', pr: 40}]);
  });
});

describe('an owner-review label with no pull request', () => {
  test('orient lists an owner-review issue with no open pull request as an anomaly', () => {
    const plan = orient({...base, status: status(), ownerReview: {issues: [12, 13], prBranches: ['feat/issue-13']}});
    const named = plan.anomalies.filter(a => a.includes('owner-review'));
    expect(named).toHaveLength(1);
    expect(named[0]).toContain('#12');
    expect(named[0]).toContain('the engine skips it');
  });
});

describe('a supervisor in the scope of the session that asks', () => {
  const cgroup = (unit: string) => `0::/user.slice/app.slice/${unit}\n`;

  test('a supervisor in the caller\'s session scope is an anomaly that names the scope', () => {
    const line = supervisorScopeAnomaly(cgroup('agent-session.scope'), cgroup('agent-session.scope'));
    expect(line).toContain('agent-session.scope');
    expect(line).toContain('stop the supervisor, then run `supervise --detach` again');
  });

  test('a supervisor in a forger scope, a service or another scope is no anomaly', () => {
    for (const unit of ['forger-supervisor-ab12.scope', 'forger-supervisor.service']) expect(supervisorScopeAnomaly(cgroup(unit), cgroup(unit))).toBeNull();
    expect(supervisorScopeAnomaly(cgroup('other.scope'), cgroup('agent-session.scope'))).toBeNull();
    expect(supervisorScopeAnomaly(null, cgroup('agent-session.scope'))).toBeNull();
    expect(supervisorScopeAnomaly(null, null)).toBeNull();
    expect(supervisorScopeAnomaly('1:name=systemd:/a.scope\n', '1:name=systemd:/a.scope\n')).toBeNull();
  });
});
