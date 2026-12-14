import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {backlogFrom, type BacklogData} from '../../backlog';
import {mergeConfig} from '../../config';
import {localStateFor} from '../../adapters';
import {AutomationRunner} from '../runner';
import {recover, type RecoveryPorts} from '../recovery';
import {terminalEvent} from '../events';
import {asideKind} from './kind';
import {setAsideUpdate, type SetAsideEntry} from './track';
import {ticketFingerprint, unresolvedTickets, type TicketNow} from './resolved';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, {recursive: true, force: true});
});

function setup(count: number, output: (root: string, run: number) => string, remoteHead: () => string = () => 'aaa') {
  const root = mkdtempSync(join(tmpdir(), 'forger-aside-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'), {recursive: true});
  const config = mergeConfig({
    tracker: {kind: 'github', label: 'ready-for-agent'},
    limits: {maxStallIterations: 2, maxSetAside: 2, maxConsecutiveDeclines: 9, pauseAfterFailure: 0, pauseBetweenIterations: 0},
  });
  const features = Object.fromEntries(
    Array.from({length: count}, (_, i) => [`issue-${i + 1}`, {priority: 'P1', status: 'not_started', depends_on: [], body: '## Acceptance\n- [ ] `bun run check` exits 0\n'}])
  );
  const backlog = backlogFrom(() => ({features}) as unknown as BacklogData, config);
  let runs = 0;
  const runner = new AutomationRunner(root, config, backlog, {
    stateStore: localStateFor(root, config),
    agent: {run: async () => ({exitCode: 0, signal: null, output: output(root, ++runs), timedOut: false})},
    gitRunner: cmd => (cmd.startsWith("git ls-remote origin 'refs/heads/") ? `${remoteHead()}\trefs/heads/main` : ''),
    sleep: async () => {},
  });
  const halted = () => existsSync(join(root, '.forger', 'HALT'));
  const state = () => JSON.parse(readFileSync(join(root, '.forger', 'state.json'), 'utf-8'));
  const events = () => readFileSync(join(root, '.forger', 'events.jsonl'), 'utf-8');
  return {runner, root, backlog, halted, state, events};
}

const stop = (why: string) => `<process>stop</process> ${why}`;

describe('the set-aside run', () => {
  test('a run of ticket-scoped set-asides does not halt the loop', async () => {
    const s = setup(3, () => stop('too large: split it'));
    for (const i of [1, 2, 3]) await s.runner.runIteration(i);
    expect(s.halted()).toBe(false);
    expect(s.state().consecutive_set_asides).toBe(0);
    expect(s.state().stall_count).toBe(0);
    expect(s.state().set_aside_tasks.map((e: SetAsideEntry) => e.ticket)).toEqual(['issue-1', 'issue-2', 'issue-3']);
    expect(s.backlog.next()).toBeNull();
  });

  test('a run of ticket-scoped set-asides with nothing left workable ends as blocked on the owner', async () => {
    const s = setup(2, () => stop('needs the owner\'s decision on the wording'));
    await s.runner.run(5);
    expect(s.halted()).toBe(false);
    expect(s.events()).toContain('"event":"blocked_on_owner"');
    expect(s.events()).toContain('issue-2 set aside');
  });

  test('a run of shared-cause set-asides halts at maxSetAside', async () => {
    const s = setup(3, () => stop('the base branch is red'));
    await s.runner.runIteration(1, false);
    expect(s.halted()).toBe(false);
    await s.runner.runIteration(2, false);
    expect(readFileSync(join(s.root, '.forger', 'HALT'), 'utf-8')).toContain('Set aside 2 tickets in a row');
  });

  test('a reason the engine cannot classify counts as shared', () => {
    expect(asideKind('something odd happened')).toBe('shared');
    expect(asideKind('the worker stopped and gave no reason')).toBe('shared');
  });

  test('a merge into the base branch made outside the loop resets the set-aside run', async () => {
    let head = 'aaa';
    const s = setup(3, () => stop('network is down'), () => head);
    await s.runner.runIteration(1, false);
    head = 'bbb';
    await s.runner.runIteration(2, false);
    expect(s.halted()).toBe(false);
    expect(s.state().consecutive_set_asides).toBe(1);
    await s.runner.runIteration(3, false);
    expect(s.halted()).toBe(true);
  });

  test('a decline is counted in the decline run and not in the set-aside run', async () => {
    const s = setup(2, (root, run) => {
      writeFileSync(join(root, '.forger', 'declined.json'), JSON.stringify({ticket: `issue-${run}`, reason: 'blocked', detail: 'no token', at: ''}));
      return stop('declined: no token');
    });
    await s.runner.runIteration(1);
    expect(s.state().consecutive_declines).toBe(1);
    expect(s.state().consecutive_set_asides).toBe(0);
    expect(s.state().set_aside_tasks).toEqual([]);
  });

  test('the set-aside halt message names each ticket, its reason and its kind', () => {
    const entry = (ticket: string, reason: string): SetAsideEntry => ({ticket, reason, iteration: 1, footprint: null, kind: asideKind(reason)});
    const first = setAsideUpdate([], 0, entry('issue-1', 'network is down\nmore detail'), false, 2);
    const halt = setAsideUpdate(first.set_aside_tasks, first.consecutive_set_asides, entry('issue-2', 'bad credentials'), false, 2).halt;
    expect(halt).toContain('- issue-1 (shared): network is down');
    expect(halt).toContain('- issue-2 (shared): bad credentials');
    expect(halt).not.toContain('more detail');
  });
});

describe('a new run', () => {
  test('keeps the entries its count stands on, so a later halt names them all', async () => {
    const s = setup(2, () => stop('network is down'));
    await s.runner.run(1);
    await s.runner.run(1);
    expect(readFileSync(join(s.root, '.forger', 'HALT'), 'utf-8')).toContain('- issue-1 (shared): network is down');
  });
});

describe('asideKind', () => {
  test.each([
    'too large: split it',
    'unclear: which screen is meant',
    'blocked: needs a decision from the owner',
    'verify gave no verdict for criterion 2',
    'PR #4 from another account holds the ticket',
  ])('"%s" is the ticket\'s own', reason => {
    expect(asideKind(reason)).toBe('ticket');
  });

  test.each([
    'needs API keys',
    'authentication failed',
    'could not resolve host',
    'main is red, so the cause is unclear',
    'gates fail on an untouched tree',
    'verify refused: the engine source has uncommitted changes',
  ])('"%s" is shared', reason => {
    expect(asideKind(reason)).toBe('shared');
  });

  test('a conflict stop, or a verdict that did not pass, is the ticket\'s own', () => {
    expect(asideKind('x', {conflict: true})).toBe('ticket');
    expect(asideKind('x', {verdict: 'unclear'})).toBe('ticket');
    expect(asideKind('x', {verdict: 'block'})).toBe('ticket');
    expect(asideKind('x', {verdict: 'pass'})).toBe('shared');
    expect(asideKind('network is down', {verdict: 'block'})).toBe('shared');
  });
});

describe('recovering a set-aside halt', () => {
  const reason = 'Set aside 2 tickets in a row for shared causes, with no merge between them:\n- issue-1 (shared): a\n- issue-2 (shared): b';
  const before = {labels: ['needs-human'], body: 'text'};
  const entries: SetAsideEntry[] = ['issue-1', 'issue-2'].map(ticket => ({ticket, reason: 'a', iteration: 1, footprint: null, seen: ticketFingerprint(before)}));
  const same: TicketNow = {closed: false, merged: false, facts: before};

  function ports(now: Record<string, TicketNow>, texts: string[] = [`Halted: ${reason}`]) {
    const resumed: string[] = [];
    const p: RecoveryPorts = {
      verify: async () => ({decision: 'pass', open: []}),
      fileTicket: () => '',
      resume: d => void resumed.push(d),
      mergedPrOfTicket: () => null,
      haltTexts: () => texts,
      unresolved: tickets => unresolvedTickets(tickets, entries, t => now[t] ?? null),
    };
    return {p, resumed};
  }
  const halt = terminalEvent('halted', 2, null, reason);

  test('recover clears a set-aside halt once every ticket in the run has changed or merged', async () => {
    const waiting = ports({'issue-1': {...same, facts: {labels: ['needs-human'], body: 'edited'}}, 'issue-2': same});
    const kept = await recover(halt, waiting.p);
    expect(kept.recovered).toBe(false);
    expect(kept.detail).toContain('issue-2');
    expect(waiting.resumed).toEqual([]);

    const done = ports({'issue-1': {...same, facts: {labels: ['ready-for-agent'], body: 'text'}}, 'issue-2': {...same, merged: true}});
    expect((await recover(halt, done.p)).recovered).toBe(true);
    expect(done.resumed[0]).toContain('issue-1, issue-2');
  });

  test('a closed ticket counts as changed, and one that cannot be read does not', () => {
    expect(unresolvedTickets(['issue-1'], entries, () => ({...same, closed: true}))).toEqual([]);
    expect(unresolvedTickets(['issue-1'], entries, () => null)).toEqual(['issue-1']);
  });

  test('recover leaves a halt the owner wrote by hand', async () => {
    const all = {'issue-1': {...same, closed: true}, 'issue-2': {...same, closed: true}};
    for (const texts of [['stop for the release'], [`Halted: ${reason}`, 'stop for the release'], []]) {
      const p = ports(all, texts);
      expect((await recover(halt, p.p)).recovered).toBe(false);
      expect(p.resumed).toEqual([]);
    }
  });
});
