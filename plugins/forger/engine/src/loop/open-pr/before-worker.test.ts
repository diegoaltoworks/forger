import {afterEach, describe, expect, test} from 'bun:test';
import {appendFileSync, mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {type BacklogData, backlogFrom} from '../../backlog';
import type {AgentResult, AgentRunOptions} from '../../ports';
import {localStateFor} from '../../adapters';
import {mergeConfig} from '../../config';
import {eventLine, parseAllEvents, parseWatchedEvents, terminalEvent} from '../events';
import type {PrFact} from '../pr-checks';
import {decideOutcome, type RunFacts} from '../outcome';
import {AutomationRunner} from '../runner';
import type {Decision} from '../verdict';
import {beforeWorker, greenPrLine, greenPrs, handedOverPr, logTail, openPrMove, sentBackOf, verdictSinceSendBack, type FoundPr, type OpenPrPorts} from '.';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const LOOP = 'loop-account';
const green: FoundPr = {number: 75, author: LOOP, checks: 'success', failing_checks: [], behind: false, conflicting: false};
const behind: FoundPr = {...green, behind: true};
const whenGreen: BacklogData = {features: {the_ticket: {priority: 'P1', status: 'not_started', depends_on: []}}};
const ownerReviews: BacklogData = {features: {the_ticket: {priority: 'P1', status: 'not_started', depends_on: [], body: '## Merge\n\nowner reviews\n'}}};

interface Calls {
  verify: number[];
  merge: number[];
  update: number[];
  /** The port calls in the order they came. */
  steps: string[];
  agent: AgentRunOptions[];
}

function ports(found: FoundPr | null, decision: Decision, calls: Calls, merged = true): OpenPrPorts {
  return {
    find: () => found,
    loopAccounts: () => [LOOP],
    update: pr => (calls.update.push(pr), calls.steps.push('update'), {updated: true, from: 'old-head'}),
    newHeadChecks: async (_, from) => (calls.steps.push(`checks after ${from}`), {checks: 'success', failing_checks: []}),
    verify: async pr => (calls.verify.push(pr), calls.steps.push('verify'), {decision, open: decision === 'pass' ? [] : ['Test `x` passes unmet']}),
    merge: async pr => (calls.merge.push(pr), calls.steps.push('merge'), {merged, reason: merged ? null : 'checks failed'}),
  };
}

const finished: AgentResult = {exitCode: 0, signal: null, output: '<process>complete</process>', timedOut: false};

function runner(openPr: OpenPrPorts | undefined, calls: Calls, data: BacklogData = whenGreen, gitRunner: (cmd: string) => string = () => '') {
  const root = mkdtempSync(join(tmpdir(), 'forger-open-pr-'));
  dirs.push(root);
  const config = mergeConfig({});
  const r = new AutomationRunner(root, config, backlogFrom(() => data, config), {
    stateStore: localStateFor(root, config),
    agent: {run: async opts => (calls.agent.push(opts), finished)},
    gitRunner,
    uuid: () => '00000000-0000-0000-0000-000000000000',
    openPr,
  });
  return {runner: r, root};
}

const fresh = (): Calls => ({verify: [], merge: [], update: [], steps: [], agent: []});

describe('an open pull request before a worker', () => {
  test('a picked ticket whose pull request is open and green is verified and merged with no worker started', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports(green, 'pass', calls), calls);
    expect(await r.runIteration(1)).toBe(true);
    expect(calls.verify).toEqual([75]);
    expect(calls.merge).toEqual([75]);
    expect(calls.agent).toEqual([]);
    expect(r.statusReport().halted).toBe(false);
  });

  const approvedData: BacklogData = {features: {the_ticket: {priority: 'P1', status: 'not_started', depends_on: [], body: '## Merge\n\nowner reviews\n\n## Decisions\n\n- 2030-01-01, the-owner: approved\n'}}};

  test('an approved owner-review ticket is merged by the engine once green and verified', async () => {
    const calls = fresh();
    const {runner: r, root} = runner(ports(green, 'pass', calls), calls, approvedData);
    expect(await r.runIteration(1)).toBe(true);
    expect(calls.steps).toEqual(['verify', 'merge']);
    expect(calls.agent).toEqual([]);
    const config = mergeConfig({});
    const merged = parseAllEvents(localStateFor(root, config).readEvents()).find(e => e.event === 'merged');
    expect(merged?.reason).toBe('PR #75: approved ahead by the owner');
  });

  test('an approved owner-review ticket whose pull request is not passing is not merged', async () => {
    for (const [found, decision] of [[green, 'block'], [{...green, checks: 'failure', failing_checks: ['gates']}, 'pass']] as Array<[FoundPr, Decision]>) {
      const calls = fresh();
      const {runner: r} = runner(ports(found, decision, calls), calls, approvedData);
      await r.runIteration(1);
      expect(calls.merge).toEqual([]);
    }
  });

  test('a pull request the owner sent back goes to a worker even when the ticket is approved', async () => {
    const calls = fresh();
    expect(await beforeWorker('the_ticket', false, ports(green, 'pass', calls), () => {}, {why: 'the wording is wrong'})).toEqual(expect.objectContaining({merged: false, note: expect.stringContaining('the wording is wrong')}));
    expect(calls.steps).toEqual([]);
  });

  test('an owner-review ticket without approval still stops for the owner', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports(green, 'pass', calls), calls, ownerReviews);
    await r.runIteration(1);
    expect(calls.steps).toEqual(['verify']);
    expect(calls.merge).toEqual([]);
  });

  test('a picked ticket whose open pull request failed verify starts a worker that is told what refused it', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports(green, 'block', calls), calls);
    await r.runIteration(1);
    expect(calls.merge).toEqual([]);
    expect(calls.agent).toHaveLength(1);
    expect(calls.agent[0]?.prompt).toContain('PR #75');
    expect(calls.agent[0]?.prompt).toContain('verify said block');
  });

  test('a failed check starts a worker told which check failed, and nothing is verified', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports({...green, checks: 'failure', failing_checks: ['gates']}, 'pass', calls), calls);
    await r.runIteration(1);
    expect(calls.verify).toEqual([]);
    expect(calls.agent[0]?.prompt).toContain('failing checks: gates');
  });

  test('the worker prompt for a ticket with a failing pull request names the check and its last log lines', async () => {
    const calls = fresh();
    const failing: FoundPr = {...green, checks: 'failure', failing_checks: ['gates'], failing_logs: [{name: 'gates', tail: ['expected 1', 'received 2']}]};
    const {runner: r} = runner(ports(failing, 'pass', calls), calls);
    await r.runIteration(1);
    const prompt = calls.agent[0]?.prompt ?? '';
    expect(prompt).toContain('PR #75');
    expect(prompt).toContain('### gates');
    expect(prompt).toContain('expected 1\nreceived 2');
    expect(prompt).toContain('Rebase on the base branch and fix the failing check before anything else');
  });

  test('a log is cut to its last lines without timestamps', () => {
    const log = Array.from({length: 40}, (_, i) => `gates\tRun\t2026-01-01T00:00:00.000Z line ${i}`).join('\n');
    const tail = logTail(`${log}\n\n`, 3);
    expect(tail).toEqual(['line 37', 'line 38', 'line 39']);
  });

  test('three iterations that find the same open green pull request write no halt', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports(green, 'pass', calls), calls);
    for (const n of [1, 2, 3]) await r.runIteration(n);
    expect(calls.agent).toEqual([]);
    expect(calls.merge).toEqual([75, 75, 75]);
    expect(r.statusReport().halted).toBe(false);
  });

  test('a ticket whose Merge section says owner reviews is not merged by the engine before a worker', async () => {
    const calls = fresh();
    const {runner: r, root} = runner(ports(green, 'pass', calls), calls, ownerReviews);
    await r.runIteration(1);
    expect(calls.merge).toEqual([]);
    expect(calls.agent).toEqual([]);
    expect(localStateFor(root, mergeConfig({})).readState()).toContain('"owner-review"');
  });
});

describe('a pull request behind its base', () => {
  const events = (root: string) => parseAllEvents(localStateFor(root, mergeConfig({})).readEvents());

  test('a behind pull request with no conflict is updated, verified and merged with no worker', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports(behind, 'pass', calls), calls);
    expect(await r.runIteration(1)).toBe(true);
    expect(calls.steps).toEqual(['update', 'checks after old-head', 'verify', 'merge']);
    expect(calls.agent).toEqual([]);
  });

  test('a pull request that conflicts with the base goes to a worker told that it conflicts', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports({...behind, conflicting: true}, 'pass', calls), calls);
    await r.runIteration(1);
    expect(calls.steps).toEqual([]);
    expect(calls.agent).toHaveLength(1);
    expect(calls.agent[0]?.prompt).toContain('PR #75');
    expect(calls.agent[0]?.prompt).toContain('it conflicts with the base branch');
  });

  test('an update of a behind branch is recorded as a branch_updated event', async () => {
    const calls = fresh();
    const {runner: r, root} = runner(ports(behind, 'pass', calls), calls);
    await r.runIteration(1);
    expect(events(root).filter(e => e.event === 'branch_updated')).toMatchObject([{ticket: 'the_ticket', reason: 'PR #75'}]);
    expect(parseWatchedEvents(localStateFor(root, mergeConfig({})).readEvents()).map(e => e.event)).toContain('branch_updated');
  });

  test('failed checks on the updated head send the ticket to a worker', async () => {
    const calls = fresh();
    const failing: OpenPrPorts = {...ports(behind, 'pass', calls), newHeadChecks: async () => ({checks: 'failure', failing_checks: ['gates']})};
    const {runner: r} = runner(failing, calls);
    await r.runIteration(1);
    expect(calls.verify).toEqual([]);
    expect(calls.merge).toEqual([]);
    expect(calls.agent[0]?.prompt).toContain('failing checks: gates');
    expect(calls.agent[0]?.prompt).toContain('fetch that branch');
  });

  test('a failed update sends the ticket to a worker and records no event', async () => {
    const calls = fresh();
    const broken: OpenPrPorts = {...ports(behind, 'pass', calls), update: () => ({updated: false, reason: 'its branch could not be updated from main: no'})};
    const {runner: r, root} = runner(broken, calls);
    await r.runIteration(1);
    expect(calls.verify).toEqual([]);
    expect(calls.agent[0]?.prompt).toContain('could not be updated from main');
    expect(events(root).filter(e => e.event === 'branch_updated')).toEqual([]);
  });

  test('a verdict that is not a pass on the updated head sends the ticket to a worker', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports(behind, 'unclear', calls), calls);
    await r.runIteration(1);
    expect(calls.merge).toEqual([]);
    expect(calls.agent[0]?.prompt).toContain('verify said unclear');
  });

  test('an owner reviews ticket and another account are not updated', async () => {
    const calls = fresh();
    await runner(ports(behind, 'pass', calls), calls, ownerReviews).runner.runIteration(1);
    await runner(ports({...behind, author: 'someone-else'}, 'pass', calls), calls).runner.runIteration(1);
    expect(calls.update).toEqual([]);
    expect(calls.merge).toEqual([]);
  });
});

describe('openPrMove', () => {
  test('a pull request another account opened is left alone', () => {
    expect(openPrMove({...green, author: 'someone-else'}, false, [LOOP])).toEqual({move: 'none'});
    expect(openPrMove(green, false, [])).toEqual({move: 'none'});
  });

  test('pending checks are finished, since merge waits for them', () => {
    expect(openPrMove({...green, checks: 'pending'}, false, [LOOP])).toEqual({move: 'finish', pr: 75});
  });

  test('no open pull request starts the worker as before', async () => {
    const calls = fresh();
    expect(await beforeWorker('the_ticket', false, ports(null, 'pass', calls))).toEqual({merged: false, note: null, detail: null});
  });

  test('a refused merge hands the worker the reason', async () => {
    const calls = fresh();
    const r = await beforeWorker('the_ticket', false, ports(green, 'pass', calls, false));
    expect(r.merged).toBe(false);
    expect(r.merged ? '' : r.note).toContain('merge refused: checks failed');
  });
});

describe('a run that ends with its pull request pushed', () => {
  const open: PrFact = {number: 75, state: 'OPEN', merged: false, checks: 'success', checks_ok: true, failing_checks: [], head: 'h'};
  const facts: RunFacts = {
    merged: false, pushed: true, branch: 'feat/the_ticket', ticket: 'the_ticket', enginePick: 'the_ticket', declined: null, claim: 'complete', stopReason: null,
    exitCode: 0, signal: null, timedOut: false, timeoutMinutes: 45, baseBranch: 'main', backlogCompleted: false, unclean: null, infraError: null,
    conflict: null, pr: open, verdict: null,
  };

  test('a run that ends with a pushed pull request that is not failing does not count as a failure', async () => {
    expect(decideOutcome(facts)).toMatchObject({status: 'waiting-verify', result: 'neutral', halt: null});
    expect(decideOutcome({...facts, claim: null, timedOut: true})).toMatchObject({status: 'waiting-verify', result: 'neutral'});
    const calls = fresh();
    const pr = JSON.stringify({number: 75, state: 'OPEN', headRefOid: 'h', statusCheckRollup: [{__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'SUCCESS'}]});
    const git = (cmd: string): string => {
      const after = calls.agent.length > 0;
      if (cmd === 'git branch --show-current') return 'main';
      if (cmd === "git rev-parse 'origin/main'") return 'aaa';
      if (cmd === 'git reflog --format=%gs') return after ? 'checkout: moving from feat/the_ticket to main\ncheckout: moving from main to feat/the_ticket\nold' : 'old';
      if (cmd.startsWith('gh pr view feat/the_ticket')) return pr;
      if (cmd === "git ls-remote --heads origin 'feat/the_ticket'") return 'ccc';
      return '';
    };
    const {runner: r, root} = runner(undefined, calls, whenGreen, git);
    await r.runIteration(1);
    const state = localStateFor(root, mergeConfig({})).readState();
    expect(state).toContain('"consecutive_failures": 0');
    expect(state).toContain('"status": "waiting-verify"');
  });

  test('a claim of completion with no pull request and nothing merged is still a failure', () => {
    expect(decideOutcome({...facts, pushed: false, branch: null, pr: null})).toMatchObject({status: 'failed', result: 'failure'});
  });

  test('a pushed pull request with a failed check is still a failure', () => {
    expect(decideOutcome({...facts, pr: {...open, checks: 'failure', checks_ok: false}})).toMatchObject({result: 'failure'});
  });
});

describe('a sent back pull request', () => {
  const events = [{event: 'sent_back', ticket: 'the_ticket', reason: 'PR #75: the wording is wrong', head: 'abc'}];

  test("the worker after send-back is told the pull request and the owner's reason", async () => {
    const calls = fresh();
    const {runner: r, root} = runner(ports(behind, 'pass', calls), calls, ownerReviews);
    appendFileSync(join(root, mergeConfig({}).paths.events), eventLine(terminalEvent('sent_back', 0, 'the_ticket', 'PR #75: the wording is wrong', new Date(), {head: 'abc'})));
    await r.runIteration(1);
    expect(calls.agent[0]?.prompt).toContain('PR #75 for this ticket is already open');
    expect(calls.agent[0]?.prompt).toContain('the owner sent it back: the wording is wrong');
    expect(calls.agent[0]?.prompt).toContain('the engine verifies PR #75 after the run and the owner merges it');
    expect([calls.update, calls.verify, calls.merge]).toEqual([[], [], []]);
  });

  test('a later hand-over or merge closes the send-back', () => {
    expect(sentBackOf(events, 'the_ticket')).toEqual({why: 'the wording is wrong', head: 'abc'});
    expect(sentBackOf(events, 'another')).toBeNull();
    for (const event of ['owner_review', 'merged', 'owner_merged']) {
      expect(sentBackOf([...events, {event, ticket: 'the_ticket', reason: 'PR #75'}], 'the_ticket')).toBeNull();
    }
  });

  test('a hand-over names its pull request until a send-back or a merge closes it', () => {
    const handed = {event: 'owner_review', ticket: 'the_ticket', reason: 'PR #75'};
    expect(handedOverPr([...events, handed], 'the_ticket')).toBe(75);
    expect(handedOverPr([handed], 'another')).toBeNull();
    for (const event of ['sent_back', 'merged', 'owner_merged']) {
      expect(handedOverPr([handed, {event, ticket: 'the_ticket', reason: 'PR #75'}], 'the_ticket')).toBeNull();
    }
  });

  test('a verdict for the head the owner sent back does not count', () => {
    const back = {why: 'x', head: 'abc'};
    expect(verdictSinceSendBack('pass', 'abc', back)).toBeNull();
    expect(verdictSinceSendBack('pass', 'def', back)).toBe('pass');
    expect(verdictSinceSendBack('pass', 'abc', null)).toBe('pass');
  });
});

describe('the green ticket pull requests', () => {
  const NOW = Date.parse('2026-01-01T01:00:00Z');
  const done = (conclusion: string, at = '2026-01-01T00:00:00Z') => ({__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion, startedAt: at, completedAt: at});
  const listed = (number: number, rollup: unknown[], over: Record<string, unknown> = {}) => ({number, headRefName: `feat/issue-${number}`, headRefOid: `h${number}`, author: {login: LOOP}, labels: [], statusCheckRollup: rollup, ...over});
  const list = (prs: ReturnType<typeof listed>[], verdictOf: () => Decision | null = () => null) => greenPrs(prs, NOW, [LOOP], 'owner-review', verdictOf);

  test('status lists an open ticket pull request that is green and unmerged', () => {
    const [g] = list([listed(5, [done('SUCCESS')])], () => 'pass');
    expect(g).toEqual({pr: 5, ticket: 'issue-5', head: 'h5', green_for_seconds: 3600, verdict: 'pass', owner_review: false});
    expect(greenPrLine(g!)).toBe('PR #5 (issue-5) is green for 60 min and not merged: verdict pass');
    expect(greenPrLine({...g!, verdict: null, owner_review: true, green_for_seconds: null})).toContain('no verdict for its head; waits for the owner');
  });

  test('a failing, pending or unchecked pull request, another account and a branch with no ticket are not listed', () => {
    const prs = [
      listed(1, [done('FAILURE')]),
      listed(2, [{__typename: 'CheckRun', name: 'gates', status: 'IN_PROGRESS', startedAt: '2026-01-01T00:00:00Z'}]),
      listed(3, []),
      listed(4, [done('SUCCESS')], {author: {login: 'someone'}}),
      listed(6, [done('SUCCESS')], {headRefName: 'fix/x'}),
    ];
    expect(list(prs)).toEqual([]);
  });

  test('the owner-review label is carried', () => {
    expect(list([listed(5, [done('SUCCESS')], {labels: [{name: 'owner-review'}]})])[0]!.owner_review).toBe(true);
  });
});
