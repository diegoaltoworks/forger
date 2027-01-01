import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {localStateFor} from '../../adapters';
import {backlogFrom, type BacklogData} from '../../backlog';
import {mergeConfig} from '../../config';
import {AutomationRunner} from '../runner';
import {mergedBeforeStart} from './merged-before';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const data = {features: {tk_a: {priority: 'P1', status: 'not_started', depends_on: []}}} as BacklogData;

/** The ticket's PR reads merged; `before` says whether its merge commit was on the base when the run started. */
async function runOn(before: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'forger-merged-before-'));
  dirs.push(root);
  const config = mergeConfig({});
  const store = localStateFor(root, config);
  const runner = new AutomationRunner(root, config, backlogFrom(() => data, config), {
    stateStore: store,
    gitRunner: cmd => {
      if (cmd === 'git branch --show-current') return 'feat/tk_a';
      if (cmd === "git rev-parse 'origin/main'") return 'base0';
      if (cmd.startsWith('gh pr view feat/tk_a ')) return JSON.stringify({number: 7, state: 'MERGED', headRefOid: 'h', statusCheckRollup: []});
      if (cmd.startsWith('gh pr view 7 --json mergeCommit')) return 'merge7';
      if (cmd === "git merge-base --is-ancestor 'merge7' 'base0' && echo yes") return before ? 'yes' : '';
      return '';
    },
    agent: {run: async () => ({exitCode: 0, signal: null, output: 'already merged\n<process>stop</process>', timedOut: false})},
    sleep: async () => {},
  });
  await runner.runIteration(1);
  return JSON.parse(store.readState() ?? '{}') as {stall_count: number; status: string; completed_iterations: number};
}

describe('a run on a merged ticket', () => {
  test('a run on a ticket merged before it started counts as a stall', async () => {
    expect(await runOn(true)).toMatchObject({status: 'already-merged', stall_count: 1, completed_iterations: 0});
  });

  test('a merge that landed during the run is still the run\'s', async () => {
    // Judged as this run's own merge, which has no verdict.
    expect(await runOn(false)).toMatchObject({status: 'halted', last_error: expect.stringContaining('no verdict recorded')});
  });
});

describe('mergedBeforeStart', () => {
  test('is false when it cannot be told', () => {
    expect(mergedBeforeStart(() => 'yes', 7, '')).toBe(false);
    expect(
      mergedBeforeStart(
        () => {
          throw new Error('offline');
        },
        7,
        'base0'
      )
    ).toBe(false);
  });
});
