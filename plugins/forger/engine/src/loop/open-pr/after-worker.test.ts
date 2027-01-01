import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, readFileSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {localStateFor} from '../../adapters';
import {type BacklogData, backlogFrom} from '../../backlog';
import {mergeConfig} from '../../config';
import {parseAllEvents} from '../events';
import type {ChecksConclusion} from '../pr-checks';
import {AutomationRunner} from '../runner';
import type {AutomationState} from '../state';
import {finishPr, fixRound, type FoundPr, type MergeAnswer, type OpenPrPorts, type VerifyAnswer} from '.';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const ticket = (id: string, body?: string): BacklogData => ({features: {[id]: {priority: 'P1', status: 'not_started', depends_on: [], ...(body ? {body} : {})}}});
const PASS: VerifyAnswer = {decision: 'pass', open: []};
const BLOCK: VerifyAnswer = {decision: 'block', open: ['c1 not_met']};

interface Scene {
  checks?: ChecksConclusion;
  answers?: VerifyAnswer[];
  merge?: MergeAnswer;
  body?: string;
  output?: string;
  changes?: string[];
  /** Whether each run pushes a new head. */
  pushes?: boolean;
  verifyThrows?: boolean;
  id?: string;
  behind?: boolean;
  /** The worker runs in a container, so this checkout never leaves its base branch. */
  container?: boolean;
  /** Answers a command before the fake does. */
  git?: (cmd: string) => string | undefined;
}

/** A worker that opens PR #75 and exits; the engine's ports record what it does next. */
function loop(scene: Scene = {}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-after-worker-'));
  dirs.push(root);
  const config = mergeConfig({});
  const id = scene.id ?? 'the_ticket';
  const steps: string[] = [];
  const prompts: string[] = [];
  const answers = [...(scene.answers ?? [PASS])];
  const now = {checks: scene.checks ?? 'success'};
  const settled = new Map<string, VerifyAnswer>();
  const head = () => (scene.pushes === false ? 'h1' : `h${prompts.length}`);
  let merged = false;
  const rollup = () => [{__typename: 'CheckRun', name: 'gates', status: now.checks === 'pending' ? 'IN_PROGRESS' : 'COMPLETED', conclusion: now.checks === 'success' ? 'SUCCESS' : now.checks === 'failure' ? 'FAILURE' : ''}];
  const gitRunner = (cmd: string): string => {
    const own = scene.git?.(cmd);
    if (own !== undefined) return own;
    if (cmd === "git rev-parse 'origin/main'") return 'aaa';
    if (cmd === 'git branch --show-current') return prompts.length > 0 && !scene.container ? `feat/${id}` : 'main';
    if (cmd.startsWith('git ls-remote --heads origin')) return 'ccc';
    if (cmd.startsWith(`gh pr view feat/${id}`) && prompts.length > 0) return JSON.stringify({number: 75, state: merged ? 'MERGED' : 'OPEN', headRefOid: head(), statusCheckRollup: rollup()});
    return '';
  };
  const openPr: OpenPrPorts = {
    find: (): FoundPr | null => (prompts.length === 0 ? null : {number: 75, head: head(), author: 'loop', checks: now.checks, failing_checks: now.checks === 'failure' ? ['gates'] : [], behind: scene.behind === true, conflicting: false}),
    loopAccounts: () => ['loop'],
    update: () => (scene.behind ? {updated: true, from: head()} : {updated: false, reason: 'not behind'}),
    newHeadChecks: async () => ({checks: 'success', failing_checks: []}),
    engineChanges: async () => scene.changes ?? [],
    recorded: async (_, h) => settled.get(h) ?? null,
    verify: async () => {
      steps.push('verify');
      if (scene.verifyThrows) throw new Error('PR #75 targets weak, not the base branch main');
      const answer = (answers.length > 1 ? answers.shift() : answers[0]) ?? PASS;
      settled.set(head(), answer);
      return answer;
    },
    merge: async () => {
      steps.push('merge');
      const answer = scene.merge ?? {merged: true, reason: null};
      merged = answer.merged;
      return answer;
    },
  };
  const runner = new AutomationRunner(root, config, backlogFrom(() => ticket(id, scene.body), config), {
    stateStore: localStateFor(root, config),
    gitRunner,
    agent: {
      run: async o => {
        prompts.push(o.prompt);
        steps.push('worker');
        return {exitCode: 0, signal: null, output: scene.output ?? '<process>complete</process>', timedOut: false};
      },
    },
    openPr,
    ...(scene.container ? {sandbox: {inside: {root: '/work', files: '/work/.git'}, prepare: () => ({ok: true as const, ticket: id, path: root}), cleanup: () => null}} : {}),
  });
  const state = () => JSON.parse(readFileSync(join(root, config.paths.state), 'utf-8')) as AutomationState;
  const events = () => parseAllEvents(localStateFor(root, config).readEvents());
  const log = () => readFileSync(join(root, config.paths.log), 'utf-8');
  return {log, runner, steps, prompts, now, state, events, phases: () => readFileSync(join(root, config.paths.output, 'phases-1.jsonl'), 'utf-8')};
}

describe('after the worker exits', () => {
  test('the engine verifies and merges after the worker exits', async () => {
    const l = loop();
    expect(await l.runner.runIteration(1)).toBe(true);
    expect(l.steps).toEqual(['worker', 'verify', 'merge']);
    expect(l.state()).toMatchObject({status: 'completed', completed_iterations: 1, consecutive_failures: 0});
    expect(l.events().map(e => e.event)).toContain('merged');
    expect(l.phases()).toContain('"step":"merge"');
  });

  test('a run that opened a pull request with checks running is waiting, not failed', async () => {
    for (const container of [false, true]) {
      const l = loop({checks: 'pending', container});
      await l.runner.runIteration(1);
      expect(l.steps).toEqual(['worker']);
      expect(l.state()).toMatchObject({status: 'waiting-verify', consecutive_failures: 0, failed_iterations: 0, last_error: null});
      expect(l.events()).toContainEqual(expect.objectContaining({event: 'waiting_for_verify', reason: 'PR #75', head: 'h1'}));
    }
  });

  test('a container worker that pushed nothing is still a failure', async () => {
    const l = loop({container: true, git: cmd => (cmd.startsWith('git ls-remote --heads origin') || cmd.startsWith('gh pr view') ? '' : undefined)});
    await l.runner.runIteration(1);
    expect(l.state()).toMatchObject({status: 'failed', consecutive_failures: 1});
  });

  test('a merge stands when neither the tracker nor the checkout can follow it', async () => {
    const offline = (): never => {
      throw new Error('offline');
    };
    const l: ReturnType<typeof loop> = loop({id: 'issue-9', git: cmd => (l.steps.includes('merge') && (cmd.startsWith('git fetch --quiet') || cmd.includes('--json url')) ? offline() : undefined)});
    expect(await l.runner.runIteration(1)).toBe(true);
    expect(l.state()).toMatchObject({status: 'completed', completed_iterations: 1});
    expect(l.log()).toContain('main was not brought up to date after the merge: offline');
    expect(l.log()).toContain('done move of issue-9: offline');
  });

  test('a branch that is behind is updated, which is recorded, before it is verified', async () => {
    const l = loop({behind: true});
    expect(await l.runner.runIteration(1)).toBe(true);
    expect(l.events().find(e => e.event === 'branch_updated')).toMatchObject({ticket: 'the_ticket', reason: 'PR #75'});
    expect(l.steps).toEqual(['worker', 'verify', 'merge']);
  });

  test('a ticket the owner merges is verified and left open', async () => {
    const l = loop({body: '## Merge\n\nowner reviews\n'});
    await l.runner.runIteration(1);
    expect(l.steps).toEqual(['worker', 'verify']);
    expect(l.state()).toMatchObject({status: 'owner-review', owner_review_tasks: ['the_ticket']});
  });

  test('a pull request held for the owner at the merge is the owner\'s, not a fix round', async () => {
    const l = loop({merge: {merged: false, reason: 'changes a guard file', held: true}});
    await l.runner.runIteration(1);
    expect(l.state().status).toBe('owner-review');
    expect(l.events().filter(e => e.event === 'fix_round')).toEqual([]);
  });

  test('a stop, a decline and no open pull request leave the engine nothing to verify', async () => {
    const l = loop({output: '<process>stop</process> needs a key'});
    await l.runner.runIteration(1);
    expect(l.steps).toEqual(['worker']);
    expect(l.state().status).toBe('set-aside');
  });

  test('a changed engine halts and keeps the ticket', async () => {
    const l = loop({changes: ['src/a.ts']});
    await l.runner.runIteration(1);
    expect(l.steps).toEqual(['worker']);
    expect(l.runner.statusReport().halted).toBe(true);
    expect(l.events().find(e => e.event === 'engine_changed')?.reason).toBe('verify: src/a.ts');
    expect(l.state().set_aside_tasks).toEqual([]);
  });
});

describe('pending checks', () => {
  test('are finished in a later iteration and count as no failure', async () => {
    const l = loop({checks: 'pending'});
    await l.runner.runIteration(1);
    expect(l.steps).toEqual(['worker']);
    expect(l.state()).toMatchObject({status: 'waiting-verify', consecutive_failures: 0, failed_iterations: 0, stall_count: 0});
    l.now.checks = 'success';
    expect(await l.runner.runIteration(2)).toBe(true);
    expect(l.steps).toEqual(['worker', 'verify', 'merge']);
  });

  test('that outlast a later iteration start no worker', async () => {
    const l = loop({checks: 'pending', answers: [{decision: 'unclear', open: ['c1 cannot_tell'], pending: true}]});
    await l.runner.runIteration(1);
    await l.runner.runIteration(2);
    expect(l.steps).toEqual(['worker', 'verify']);
    expect(l.state()).toMatchObject({status: 'waiting-verify', consecutive_failures: 0});
  });
});

describe('a refused pull request', () => {
  test('is requeued for a fix round on the same pull request, with what refused it in the prompt', async () => {
    const l = loop({answers: [BLOCK, PASS]});
    await l.runner.runIteration(1);
    expect(l.state()).toMatchObject({status: 'fix-round', consecutive_failures: 0, failed_iterations: 0, stall_count: 0, set_aside_tasks: []});
    expect(await l.runner.runIteration(2)).toBe(true);
    expect(l.steps).toEqual(['worker', 'verify', 'worker', 'verify', 'merge']);
    expect(l.prompts[1]).toContain('PR #75');
    expect(l.prompts[1]).toContain('verify said block (c1 not_met)');
  });

  test('goes to the owner when its rounds are spent', async () => {
    const l = loop({answers: [BLOCK]});
    await l.runner.runIteration(1);
    await l.runner.runIteration(2);
    expect(l.steps).toEqual(['worker', 'verify', 'worker', 'verify']);
    expect(l.state()).toMatchObject({status: 'set-aside', consecutive_failures: 0});
    expect(l.state().set_aside_tasks[0]).toMatchObject({ticket: 'the_ticket', kind: 'ticket', reason: expect.stringContaining('did not pass in 2 rounds')});
    expect(l.events().filter(e => e.event === 'fix_round')).toHaveLength(1);
  });

  test('spends a round when the fix pushed nothing, and the head is not verified twice', async () => {
    const l = loop({answers: [BLOCK], pushes: false});
    await l.runner.runIteration(1);
    await l.runner.runIteration(2);
    expect(l.steps).toEqual(['worker', 'verify', 'worker']);
    expect(l.state().status).toBe('set-aside');
  });

  test('a failed check is a fix round too', async () => {
    const l = loop({checks: 'failure'});
    await l.runner.runIteration(1);
    expect(l.steps).toEqual(['worker']);
    expect(l.state()).toMatchObject({status: 'fix-round', consecutive_failures: 0});
    expect(l.events().find(e => e.event === 'fix_round')).toMatchObject({reason: 'PR #75: failing checks: gates', head: 'h1'});
  });

  test('checks that fail on later iterations spend the rounds without another worker', async () => {
    const l = loop({checks: 'pending'});
    await l.runner.runIteration(1);
    l.now.checks = 'failure';
    await l.runner.runIteration(2);
    expect(l.steps).toEqual(['worker', 'worker']);
    expect(l.state().status).toBe('set-aside');
  });

  test('a pull request verify refuses to judge is a refusal, not a crash', async () => {
    const l = loop({verifyThrows: true});
    await l.runner.runIteration(1);
    expect(l.state().status).toBe('fix-round');
    expect(l.events().find(e => e.event === 'fix_round')?.reason).toContain('targets weak');
  });

  test('an engine that could not judge spends no round', async () => {
    const l = loop({answers: [{decision: 'unclear', open: [], unavailable: 'infrastructure error: no space'}]});
    await l.runner.runIteration(1);
    expect(l.steps).toEqual(['worker', 'verify']);
    expect(l.state()).toMatchObject({status: 'waiting-verify', consecutive_failures: 0});
    expect(l.events().map(e => e.event)).not.toContain('fix_round');
  });

  test('a merge blocked by a status the engine could not post spends no round', async () => {
    const l = loop({answers: [{...PASS, unavailable: 'the verify status was not set: HTTP 502'}], merge: {merged: false, reason: 'did not merge'}});
    await l.runner.runIteration(1);
    expect(l.steps).toEqual(['worker', 'verify', 'merge']);
    expect(l.state().status).toBe('waiting-verify');
  });

  test('a branch the engine updated is refused at its new head, and the next pick starts the fix', async () => {
    const found: FoundPr = {number: 75, head: 'h1', author: 'loop', checks: 'success', failing_checks: [], behind: true, conflicting: false};
    const ports: OpenPrPorts = {find: () => found, loopAccounts: () => ['loop'], update: () => ({updated: true, from: 'h1'}), newHeadChecks: async () => ({checks: 'success', failing_checks: [], head: 'h2'}), verify: async () => BLOCK, merge: async () => ({merged: true, reason: null})};
    expect(await finishPr('the_ticket', ports, {ownerReviews: false})).toMatchObject({kind: 'refused', head: 'h2', from: 'h1'});
    const recorded = [{event: 'fix_round', ticket: 'a', head: 'h2'}];
    expect(fixRound(recorded, 'a', 'h2', 2, false)).toMatchObject({isNew: false, spent: false});
    expect(fixRound(recorded, 'a', 'h3', 2, false, 'h2')).toMatchObject({isNew: false, spent: false});
  });
});

describe('checks that GitHub never started', () => {
  const job = {__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/7/job/8'};
  const refused = (cmd: string): string | undefined => {
    if (cmd === 'gh pr view 75 --json statusCheckRollup') return JSON.stringify({statusCheckRollup: [job]});
    if (cmd.includes('/actions/jobs/')) return JSON.stringify({steps: []});
    return cmd.includes('/annotations') ? JSON.stringify([{message: 'The job was not started because payments failed.'}]) : undefined;
  };

  test('after the worker set the ticket aside for CI and spend no fix round', async () => {
    const l = loop({checks: 'failure', git: refused});
    await l.runner.runIteration(1);
    expect(l.steps).toEqual(['worker']);
    expect(l.events().map(e => e.event)).not.toContain('fix_round');
    expect(l.state().set_aside_tasks[0]).toMatchObject({kind: 'shared', ciPr: 75});
  });

  test('on a later pick spend no fix round either', async () => {
    const l = loop({checks: 'pending', git: refused});
    await l.runner.runIteration(1);
    l.now.checks = 'failure';
    await l.runner.runIteration(2);
    expect(l.events().map(e => e.event)).not.toContain('fix_round');
    expect(l.state().set_aside_tasks[0]).toMatchObject({kind: 'shared', ciPr: 75});
  });
});

describe('fixRound', () => {
  const round = (head: string) => ({event: 'fix_round', ticket: 'a', head});

  test('a later look at the same head is not another round', () => {
    expect(fixRound([round('h1')], 'a', 'h1', 2, false)).toEqual({round: 1, isNew: false, spent: false});
    expect(fixRound([round('h1')], 'a', 'h2', 2, false)).toEqual({round: 2, isNew: true, spent: true});
    expect(fixRound([round('h1')], 'a', 'h1', 2, true)).toEqual({round: 2, isNew: true, spent: true});
  });

  test('the count starts again once the owner has had the ticket, and is per ticket', () => {
    for (const event of ['set_aside', 'sent_back', 'owner_review', 'merged', 'owner_merged']) {
      expect(fixRound([round('h1'), {event, ticket: 'a'}], 'a', 'h1', 2, false).round).toBe(1);
    }
    expect(fixRound([round('h1')], 'b', 'h9', 2, true).round).toBe(1);
  });
});
