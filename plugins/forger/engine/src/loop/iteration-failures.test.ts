/** What an iteration does when a git or tracker call beside the worker fails. */

import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {localStateFor} from '../adapters';
import {type BacklogData, backlogFrom} from '../backlog';
import {mergeConfig} from '../config';
import type {CommandRunner} from '../ports';
import {type IterationContext, type Placement, remoteBaseHead} from './iteration';
import {AutomationRunner, type RunnerDeps} from './runner';
import {defaultState, type AutomationState} from './state';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

interface Scene {
  body?: string;
  git?: (cmd: string) => string | null;
  state?: Partial<AutomationState>;
  completed?: string[];
  deps?: Partial<RunnerDeps>;
  /** The worker's own PR, shown once it has run. */
  pr?: boolean;
}

function scene(s: Scene = {}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-iteration-failures-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  const config = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent'}});
  writeFileSync(join(root, config.paths.state), JSON.stringify({...defaultState(), ...s.state}));
  const load = (): BacklogData => ({
    features: Object.fromEntries(['issue-5', ...(s.completed ?? [])].map(id => [id, {priority: 'P0', status: s.completed?.includes(id) ? 'completed' : 'not_started', body: s.body ?? ''}])),
  });
  let worked = 0;
  const calls: string[] = [];
  const git: CommandRunner = cmd => {
    calls.push(cmd);
    const answer = s.git?.(cmd);
    if (answer !== null && answer !== undefined) return answer;
    if (cmd === "git rev-parse 'origin/main'") return 'aaa';
    if (cmd === 'git branch --show-current') return worked > 0 ? 'feat/issue-5' : 'main';
    if (cmd.startsWith('git ls-remote --heads origin')) return 'ccc';
    if (s.pr && worked > 0 && /^gh pr view \S+ --json number,state/.test(cmd)) {
      return JSON.stringify({number: 75, state: 'OPEN', headRefOid: 'h', statusCheckRollup: [{__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'SUCCESS'}, {__typename: 'StatusContext', context: 'forger/verify', state: 'SUCCESS'}]});
    }
    return '';
  };
  const runner = new AutomationRunner(root, config, backlogFrom(load, config), {
    stateStore: localStateFor(root, config),
    gitRunner: git,
    agent: {run: async () => (worked++, {exitCode: 0, signal: null, output: '<process>complete</process>', timedOut: false})},
    ...s.deps,
  });
  const state = (): AutomationState => JSON.parse(readFileSync(join(root, config.paths.state), 'utf-8'));
  const log = () => readFileSync(join(root, config.paths.log), 'utf-8');
  return {runner, root, state, log, calls, worked: () => worked};
}

const fail = (when: (cmd: string) => boolean) => (cmd: string): string | null => {
  if (when(cmd)) throw new Error('gh down');
  return null;
};

describe('an iteration whose calls fail', () => {
  test('a pull request whose changed files cannot be read is left for the owner', async () => {
    const f = scene({pr: true, git: fail(cmd => cmd.startsWith('gh pr diff 75 --name-only'))});
    await f.runner.runIteration(1);
    expect(f.state().status).toBe('owner-review');
    expect(f.state().owner_review_tasks).toEqual(['issue-5']);
  });

  test('an owner-review label that cannot be written is logged and the ticket is still left for the owner', async () => {
    const f = scene({pr: true, body: '## Merge\n\nowner reviews\n', git: fail(cmd => cmd.startsWith('gh pr edit 75'))});
    await f.runner.runIteration(1);
    expect(f.log()).toContain('Could not run `gh pr edit 75');
    expect(f.state().status).toBe('owner-review');
  });

  test('a probe hand back that fails halts the loop with no worker started', async () => {
    const f = scene({
      body: '## Probe\n\n- `true` exits 0\n',
      git: fail(cmd => cmd.startsWith('gh issue edit')),
      deps: {probeRunner: () => ({exitCode: 1, stdout: '', stderr: 'no'})},
    });
    await f.runner.runIteration(1);
    expect(f.worked()).toBe(0);
    expect(f.state().status).toBe('halted');
  });

  test('a worktree whose files cannot be listed starts the worker with no install', async () => {
    const installs: string[] = [];
    const f = scene();
    const placement: Placement = {
      ticket: 'issue-5',
      cwd: f.root,
      gitRunner: cmd => {
        if (cmd === 'git ls-files') throw new Error('no index');
        return '';
      },
      install: async command => (installs.push(command), {ok: true, output: ''}),
      conflicts: () => null,
      keepWork: () => false,
      finish: () => {},
    };
    await f.runner.runIteration(1, true, placement);
    expect(f.log()).toContain('No install ran for issue-5: no index');
    expect(installs).toEqual([]);
    expect(f.worked()).toBe(1);
  });

  test('a ticket the owner has since merged counts as completed', async () => {
    const f = scene({state: {owner_review_tasks: ['issue-4']}, completed: ['issue-4']});
    await f.runner.runIteration(1);
    expect(f.state().owner_review_tasks).not.toContain('issue-4');
    expect(f.state().completed_tasks).toContain('issue-4');
    expect(f.log()).toContain('The owner merged issue-4');
  });

  test('a merge the engine makes keeps the other tickets waiting for the owner', async () => {
    const f = scene({
      state: {owner_review_tasks: ['issue-4']},
      deps: {
        openPr: {
          find: () => ({number: 75, author: 'loop', checks: 'success', failing_checks: [], behind: false, conflicting: false}),
          loopAccounts: () => ['loop'],
          update: () => ({updated: false, reason: 'not behind'}),
          newHeadChecks: async () => ({checks: 'success', failing_checks: []}),
          verify: async () => ({decision: 'pass', open: []}),
          merge: async () => ({merged: true, reason: null}),
        },
      },
    });
    expect(await f.runner.runIteration(1)).toBe(true);
    expect(f.worked()).toBe(0);
    expect(f.state().owner_review_tasks).toEqual(['issue-4']);
  });

  test('a base head the remote cannot give is unknown', () => {
    const ctx = {gitRunner: () => {
      throw new Error('offline');
    }, config: {base_branch: 'main'}} as unknown as IterationContext;
    expect(remoteBaseHead(ctx)).toBeNull();
  });
});
