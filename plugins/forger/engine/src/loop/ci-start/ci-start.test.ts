import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {localStateFor} from '../../adapters';
import {backlogFrom, type BacklogData} from '../../backlog';
import {mergeConfig} from '../../config';
import {planTick} from '../../supervisor';
import type {SetAsideEntry} from '../aside';
import {neverStarted} from './refused';
import {releaseCiHeld} from './release';
import {parseAllEvents} from '../events';
import {recoveryFor, standingHalt} from '../recovery';
import {AutomationRunner} from '../runner';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const NOT_STARTED = 'The job was not started because recent account payments have failed.';

/** GitHub as the engine reads it: one open pull request per ticket, its one Actions job refused until `ci.runs`. */
function github(ci: {runs: boolean}, labels = new Map<number, string[]>()) {
  const calls: string[] = [];
  let branch = '';
  const rollup = (pr: number) => [
    {__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: ci.runs ? 'SUCCESS' : 'FAILURE', detailsUrl: `https://github.com/o/r/actions/runs/${pr}0/job/${pr}1`},
  ];
  const run = (cmd: string): string => {
    calls.push(cmd);
    if (cmd === 'git branch --show-current') return branch;
    if (cmd.startsWith('git ls-remote --heads')) return 'sha\trefs/heads/x';
    if (cmd.startsWith('git ls-remote origin')) return 'aaa\trefs/heads/main';
    const view = /^gh pr view (\S+) --json/.exec(cmd);
    if (view) {
      const pr = Number(/(\d+)'?$/.exec(view[1]!)![1]);
      return JSON.stringify({number: pr, state: 'OPEN', statusCheckRollup: rollup(pr)});
    }
    if (cmd.includes('/actions/jobs/')) return JSON.stringify({steps: []});
    if (cmd.includes('/annotations')) return JSON.stringify([{message: NOT_STARTED}]);
    const issue = /^gh issue (view|edit) (\d+)/.exec(cmd);
    if (issue) {
      const n = Number(issue[2]);
      const held = new Set(labels.get(n) ?? []);
      if (issue[1] === 'view') return cmd.includes('.labels[].name') ? [...held].join('\n') : '';
      for (const [, flag, name] of cmd.matchAll(/--(add|remove)-label '?([\w-]+)'?/g)) {
        if (flag === 'add') held.add(name!);
        else held.delete(name!);
      }
      labels.set(n, [...held]);
    }
    return '';
  };
  return {run, calls, labels, onBranch: (name: string) => (branch = name)};
}

function setup(ci: {runs: boolean}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-ci-start-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'), {recursive: true});
  const config = mergeConfig({
    tracker: {kind: 'github', label: 'ready-for-agent'},
    limits: {maxStallIterations: 2, maxSetAside: 2, pauseAfterFailure: 0, pauseBetweenIterations: 0},
  });
  const features = Object.fromEntries([1, 2, 3].map(i => [`issue-${i}`, {priority: 'P1', status: 'not_started', depends_on: [], body: '## Acceptance\n- [ ] `bun run check` exits 0\n'}]));
  const gh = github(ci);
  const runner = new AutomationRunner(root, config, backlogFrom(() => ({features}) as unknown as BacklogData, config), {
    stateStore: localStateFor(root, config),
    agent: {
      run: async opts => {
        gh.onBranch(`feat/${opts.env?.FORGER_TICKET}`);
        return {exitCode: 0, signal: null, output: '<process>stop</process> the checks failed', timedOut: false};
      },
    },
    gitRunner: gh.run,
    sleep: async () => {},
  });
  const events = () => parseAllEvents(localStateFor(root, config).readEvents());
  const state = () => JSON.parse(readFileSync(join(root, '.forger', 'state.json'), 'utf-8')) as {set_aside_tasks: SetAsideEntry[]};
  return {runner, root, gh, events, state};
}

const job = {__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/7/job/8'};
const reads = (steps: unknown[], message: string) => (cmd: string) => JSON.stringify(cmd.includes('/annotations') ? [{message}] : {steps});

describe('neverStarted', () => {
  test('is true only when every failed check has no step and says its job was not started', () => {
    expect(neverStarted(reads([], NOT_STARTED), [job])).toBe(true);
    expect(neverStarted(reads([{name: 'Run'}], NOT_STARTED), [job])).toBe(false);
    expect(neverStarted(reads([], 'Process completed with exit code 1.'), [job])).toBe(false);
    expect(neverStarted(reads([], NOT_STARTED), [job, {__typename: 'StatusContext', context: 'other-ci', state: 'FAILURE'}])).toBe(false);
    expect(neverStarted(reads([], NOT_STARTED), [])).toBe(false);
  });
});

describe('CI that never started', () => {
  test('checks that failed without starting give a halt that says CI did not start', async () => {
    const s = setup({runs: false});
    await s.runner.runIteration(1, false);
    await s.runner.runIteration(2, true);
    const halt = standingHalt(s.events());
    expect(halt?.reason).toStartWith('Set aside 2 tickets in a row, and CI did not run: GitHub did not start the jobs.');
    expect(halt?.reason).toContain("repository's Actions settings");
    expect(halt?.reason).toContain('- issue-1 (shared): CI did not run: GitHub did not start the jobs of PR #1.');
    expect(s.state().set_aside_tasks.map(e => e.ciPr)).toEqual([1, 2]);
  });

  test('the supervisor plans no recover step for a halt that says CI did not start', async () => {
    const s = setup({runs: false});
    await s.runner.runIteration(1);
    await s.runner.runIteration(2);
    const event = standingHalt(s.events())!;
    const steps = planTick({plan: {action: 'surface_halt', reason: event.reason!}, engineDied: false, halt: {event, reason: event.reason!, revertFiled: false}, waiting: []});
    expect(steps.map(step => step.step)).toEqual(['queue']);
    expect(steps[0]).toMatchObject({item: {kind: 'halt', text: expect.stringContaining("Actions settings")}});
    expect(recoveryFor('halted', event.reason).action).toBe('keep');
  });

  test('a ticket set aside because CI did not start returns to the queue once CI runs', async () => {
    const ci = {runs: false};
    const s = setup(ci);
    await s.runner.runIteration(1);
    await s.runner.runIteration(2);
    expect(s.gh.labels.get(1)).toContain('needs-human');
    s.runner.clearHalt();

    await s.runner.run(1);
    expect(s.gh.calls).toContain('gh run rerun 10 --failed');
    expect(s.gh.labels.get(1)).toContain('needs-human');

    ci.runs = true;
    await s.runner.run(1);
    // The run picks issue-1 again after the release, so only issue-2 still shows the labels the release left.
    // issue-1 was set aside last, by the run before this one, so it is released last.
    expect(s.gh.labels.get(2)).toEqual(['ready-for-agent']);
    expect(s.gh.calls.some(c => c.startsWith('gh issue edit 1 ') && c.includes('needs-human') && c.includes('--remove-label'))).toBe(true);
    expect(s.events().filter(e => e.event === 'answered').map(e => e.ticket)).toEqual(['issue-2', 'issue-1']);
  });

  test('a rerun GitHub refuses is warned about and its ticket stays held', async () => {
    const held: SetAsideEntry = {ticket: 'issue-1', reason: 'r', iteration: 1, footprint: null, ciPr: 1};
    const gh = github({runs: false});
    const run = (cmd: string): string => {
      if (cmd.startsWith('gh run rerun')) throw new Error('HTTP 403');
      return gh.run(cmd);
    };
    const warned: string[] = [];
    expect(await releaseCiHeld([held], {run, sleep: async () => {}, requeue: () => true, warn: m => warned.push(m)})).toBeNull();
    expect(warned).toEqual(['Could not rerun the Actions run 10: HTTP 403']);
  });

  test('a run that cannot be rerun does not keep the next held ticket waiting', async () => {
    const held = [1, 2].map((n): SetAsideEntry => ({ticket: `issue-${n}`, reason: 'r', iteration: n, footprint: null, ciPr: n}));
    const ci = {runs: false};
    const gh = github(ci);
    const run = (cmd: string): string => {
      if (cmd.startsWith('gh run rerun 10 ')) throw new Error('too old');
      return gh.run(cmd);
    };
    const r = await releaseCiHeld(held, {run, sleep: async () => void (ci.runs = true), requeue: () => true, warn: () => {}});
    expect(r?.released).toEqual(['issue-2']);
  });

  test('a ticket whose pull request cannot be read stays held', async () => {
    const held: SetAsideEntry = {ticket: 'issue-1', reason: 'r', iteration: 1, footprint: null, ciPr: 1};
    const run = (): string => {
      throw new Error('gh is down');
    };
    expect(await releaseCiHeld([held], {run, sleep: async () => {}, requeue: () => true, warn: () => {}})).toBeNull();
  });
});
