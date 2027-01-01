import {afterEach, describe, expect, test} from 'bun:test';
import {writeFileSync} from 'fs';
import {join} from 'path';

import {workerEnv} from '../loop';
import {githubTracker} from '../tracker';
import {markRun, moveWorkerTicket, refuseChangedEngine, refuseOtherEngine, verify} from './verify';
import {fakeGh, project, removeProjects, verifierSaying, verifyContext} from './verify-fake.test';

afterEach(removeProjects);

const broken = (message: string) => (): never => {
  throw new Error(message);
};

describe('verify', () => {
  test('without a pull request number it prints the usage', async () => {
    const c = verifyContext({values: {pr: undefined}});
    await verify.run(c.ctx);
    expect([c.err, c.codes]).toEqual([['Usage: verify --pr N [--json] [--timeout S]'], [1]]);
  });

  test('a pass is printed with the status it set', async () => {
    const c = verifyContext();
    await verify.run(c.ctx);
    expect(c.out[0]).toBe('PR #5 at abc1234: pass (forger/verify: success)\n  c1: met');
    expect(c.codes).toEqual([]);
  });

  test('--json prints the record, and a verdict that is not a pass exits 1', async () => {
    const c = verifyContext({values: {json: true}, deps: {agent: verifierSaying('not_met')}});
    await verify.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '')).toMatchObject({pr: 5, decision: 'block'});
    expect(c.codes).toEqual([1]);
  });

  test('a status GitHub refuses is said and the verdict stands', async () => {
    const run = fakeGh(undefined, cmd => (cmd.startsWith('gh api -X POST') ? broken('refused')() : undefined));
    const c = verifyContext({run});
    await verify.run(c.ctx);
    expect(c.err.join('\n')).toContain('the verdict is recorded but the forger/verify status was not set');
    expect(c.out[0]).toStartWith('PR #5 at abc1234: pass\n');
  });

  test('a verification that cannot run exits 1 with the reason', async () => {
    const c = verifyContext({run: fakeGh(undefined, cmd => (cmd.startsWith('gh pr view') ? broken('no such pull request')() : undefined))});
    await verify.run(c.ctx);
    expect(c.err.join('\n')).toContain('verify: ');
    expect(c.codes).toEqual([1]);
    expect(c.out).toEqual([]);
  });

  test('with no stand-in agent, the verifier is built for the configured sandbox', async () => {
    const c = verifyContext({deps: {agent: undefined}});
    await verify.run(c.ctx);
    expect(c.out[0]).toStartWith('PR #5 at abc1234: pass');
  });

  test('a criterion taken from the checks says which', async () => {
    const check = {__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'SUCCESS'};
    const run = fakeGh('## Acceptance\n- [ ] `bun run check` succeeds\n- [ ] other\n', cmd =>
      cmd.startsWith('gh pr view') ? JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'abc1234', headRefName: 'feat/issue-9', body: '', baseRefName: 'main', statusCheckRollup: [check]}) : undefined
    );
    const agent = {
      async run(o: {cwd: string}) {
        writeFileSync(`${o.cwd}.commands.jsonl`, `${JSON.stringify({command: 'bun test', exit: 0, output: '(pass) a real test\n'})}\n`);
        return {exitCode: 0, signal: null, output: JSON.stringify({verdict: [{criterion: 'c2', verdict: 'met', evidence: [{kind: 'command', ref: 'bun test'}]}]}), timedOut: false};
      },
    };
    const root = project({verify: {ci_proves: [{command: 'bun run check', checks: ['gates']}]}});
    const c = verifyContext({root, run, deps: {agent}});
    await verify.run(c.ctx);
    expect(c.out[0]).toContain('(taken from the checks ');
  });

  test('gates that fail once and then pass are recorded and ticketed as flaky', async () => {
    let runs = 0;
    const calls: string[] = [];
    const run = fakeGh('## Acceptance\n- [ ] Gates green\n- [ ] other\n', cmd => {
      calls.push(cmd);
      if (cmd.includes('run-the-gates') && runs++ === 0) throw new Error('(fail) clock > reads the wall clock [1.20ms]');
      return undefined;
    });
    const c = verifyContext({root: project({gates: 'run-the-gates'}), run, deps: {agent: verifierSaying('met', 'met')}});
    await verify.run(c.ctx);
    expect(c.events.join('')).toContain('flaky_gate');
    expect(calls.some(cmd => cmd.startsWith('gh issue list') && cmd.includes('flaky-gate'))).toBe(true);
  });
});

describe("the worker's own ticket", () => {
  const env = workerEnv('issue-9', 2);

  test('each line of a move and a move that cannot be made go to standard error', () => {
    const moved = verifyContext({deps: {env}, parts: {tracker: () => ({moveStatus: () => ['moved to review']})}});
    moveWorkerTicket(moved.ctx, 'review');
    expect(moved.err).toEqual(['moved to review']);
    const failed = verifyContext({deps: {env}, parts: {tracker: () => ({...githubTracker(fakeGh()), moveStatus: broken('no column')})}});
    moveWorkerTicket(failed.ctx, 'review');
    expect(failed.err).toEqual(['review move: no column']);
    expect(failed.codes).toEqual([]);
  });

  test('a time that cannot be recorded is said and nothing fails', () => {
    const root = project();
    writeFileSync(join(root, '.forger', 'output'), 'a file, not a folder');
    const c = verifyContext({root, deps: {env}});
    markRun(c.ctx, {step: 'merge', at: 1});
    expect(c.err.join('\n')).toStartWith('merge: the time was not recorded: ');
    expect(c.codes).toEqual([]);
  });
});

describe('refusing an engine', () => {
  test('a change that clears during the wait is not refused', async () => {
    const root = project({limits: {engineChangedWaitSeconds: 0.01}});
    let looks = 0;
    const run = fakeGh(undefined, cmd => (cmd.includes('status --porcelain') ? (looks++ === 0 ? ' M engine/src/a.ts\n' : '') : cmd.includes('rev-parse --show-toplevel') ? `${root}\n` : undefined));
    const c = verifyContext({root, run});
    expect(await refuseChangedEngine(c.ctx, 'merge')).toBe(false);
    expect(c.codes).toEqual([]);
  });

  const store = {appendEvent: broken('disk full'), readState: () => 'not json', readEvents: () => ''};

  test('a worker on another engine is refused even when the refusal cannot be recorded', () => {
    const env = workerEnv('issue-9', 1, '/no/such/engine');
    const c = verifyContext({values: {json: true}, deps: {env}, parts: {stateStore: store}});
    expect(refuseOtherEngine(c.ctx, 'merge')).toBe(true);
    expect(c.err).toEqual(['merge: the refusal was not recorded: disk full']);
    expect(JSON.parse(c.out[0] ?? '')).toMatchObject({refused: 'other_engine', started_by: '/no/such/engine'});
    expect(c.codes).toEqual([1]);
    const text = verifyContext({deps: {env}});
    expect(refuseOtherEngine(text.ctx, 'verify')).toBe(true);
    expect(text.err.join('\n')).toContain('verify: refused.');
    expect(text.events.join('')).toContain('worker_denied');
  });

  test('uncommitted engine changes are refused after the wait, whatever the state record holds', async () => {
    const root = project({limits: {engineChangedWaitSeconds: 0}});
    const run = fakeGh(undefined, cmd => (cmd.includes('status --porcelain') ? ' M engine/src/a.ts\n' : cmd.includes('rev-parse --show-toplevel') ? `${root}\n` : undefined));
    const c = verifyContext({root, run, values: {json: true}, deps: {sleep: async () => {}}, parts: {stateStore: store}});
    expect(await refuseChangedEngine(c.ctx, 'verify')).toBe(true);
    expect(c.err).toEqual(['verify: the refusal was not recorded: disk full']);
    expect(JSON.parse(c.out[0] ?? '')).toMatchObject({refused: 'engine_changed'});
    expect(c.codes).toEqual([1]);
  });
});
