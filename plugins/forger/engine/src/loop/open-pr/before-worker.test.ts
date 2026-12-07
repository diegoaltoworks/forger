import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {type BacklogData, backlogFrom} from '../../backlog';
import type {AgentResult, AgentRunOptions} from '../../ports';
import {localStateFor} from '../../adapters';
import {mergeConfig} from '../../config';
import type {PrFact} from '../pr-checks';
import {decideOutcome, type RunFacts} from '../outcome';
import {AutomationRunner} from '../runner';
import type {Decision} from '../verdict';
import {beforeWorker, openPrMove, type FoundPr, type OpenPrPorts} from '.';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const LOOP = 'loop-account';
const green: FoundPr = {number: 75, author: LOOP, checks: 'success', failing_checks: []};
const whenGreen: BacklogData = {features: {the_ticket: {priority: 'P1', status: 'not_started', depends_on: []}}};
const ownerReviews: BacklogData = {features: {the_ticket: {priority: 'P1', status: 'not_started', depends_on: [], body: '## Merge\n\nowner reviews\n'}}};

interface Calls {
  verify: number[];
  merge: number[];
  agent: AgentRunOptions[];
}

function ports(found: FoundPr | null, decision: Decision, calls: Calls, merged = true): OpenPrPorts {
  return {
    find: () => found,
    loopAccounts: () => [LOOP],
    verify: async pr => (calls.verify.push(pr), {decision, open: decision === 'pass' ? [] : ['Test `x` passes unmet']}),
    merge: async pr => (calls.merge.push(pr), {merged, reason: merged ? null : 'checks failed'}),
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

const fresh = (): Calls => ({verify: [], merge: [], agent: []});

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

  test('a picked ticket whose open pull request failed verify starts a worker that is told what refused it', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports(green, 'block', calls), calls);
    await r.runIteration(1);
    expect(calls.merge).toEqual([]);
    expect(calls.agent).toHaveLength(1);
    expect(calls.agent[0].prompt).toContain('PR #75');
    expect(calls.agent[0].prompt).toContain('verify said block');
  });

  test('a failed check starts a worker told which check failed, and nothing is verified', async () => {
    const calls = fresh();
    const {runner: r} = runner(ports({...green, checks: 'failure', failing_checks: ['gates']}, 'pass', calls), calls);
    await r.runIteration(1);
    expect(calls.verify).toEqual([]);
    expect(calls.agent[0].prompt).toContain('failing checks: gates');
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
    const {runner: r} = runner(ports(green, 'pass', calls), calls, ownerReviews);
    await r.runIteration(1);
    expect(calls.verify).toEqual([]);
    expect(calls.merge).toEqual([]);
    expect(calls.agent).toHaveLength(1);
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
      if (cmd === 'git rev-parse origin/main') return 'aaa';
      if (cmd === 'git reflog --format=%gs') return after ? 'checkout: moving from feat/the_ticket to main\ncheckout: moving from main to feat/the_ticket\nold' : 'old';
      if (cmd.startsWith('gh pr view feat/the_ticket')) return pr;
      if (cmd === 'git ls-remote --heads origin feat/the_ticket') return 'ccc';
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
