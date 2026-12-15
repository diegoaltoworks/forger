import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {localStateFor} from '../../adapters';
import {type BacklogData, backlogFrom} from '../../backlog';
import {mergeConfig} from '../../config';
import {AutomationRunner} from '../runner';
import {appendMark, type Mark} from './marks';
import type {PhaseClock} from './watch';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const data: BacklogData = {features: {the_ticket: {priority: 'P0', status: 'not_started', depends_on: []}}};

interface Worker {
  /** Moves the clock on and lets the engine look. */
  pass(seconds: number): void;
  push(): void;
  conclude(): void;
  merge(): void;
  mark(m: Mark): void;
  now(): number;
}

async function runWith(work: (w: Worker) => void, timedOut = false): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'forger-phases-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  const config = mergeConfig({});
  const output = join(root, config.paths.output);
  let now = Date.parse('2000-01-01T00:00:00Z');
  let tick = () => {};
  const clock: PhaseClock = {now: () => now, every: (_ms, t) => ((tick = t), () => (tick = () => {}))};
  let pushed = false;
  let concluded = false;
  let merged = false;
  const git = (cmd: string): string => {
    if (cmd.startsWith('git rev-parse --verify --quiet refs/remotes/origin/')) return pushed && !merged ? 'ccc' : '';
    if (cmd === 'git branch --show-current') return pushed ? 'feat/the_ticket' : 'main';
    if (cmd === 'git ls-remote --heads origin feat/the_ticket') return pushed ? 'ccc' : '';
    if (cmd.startsWith('git ls-tree')) return '.github/workflows/ci.yml';
    if (cmd.startsWith('gh pr view') && pushed) {
      const check = {name: 'ci', status: concluded ? 'COMPLETED' : 'IN_PROGRESS', conclusion: concluded ? 'SUCCESS' : null};
      return JSON.stringify({number: 7, state: merged ? 'MERGED' : 'OPEN', headRefOid: 'ccc', statusCheckRollup: [check]});
    }
    return '';
  };
  const runner = new AutomationRunner(root, config, backlogFrom(() => data, config), {
    stateStore: localStateFor(root, config),
    gitRunner: git,
    clock,
    agent: {
      run: async () => {
        work({
          pass: seconds => ((now += seconds * 1000), tick()),
          push: () => ((pushed = true), tick()),
          conclude: () => ((concluded = true), tick()),
          merge: () => void (merged = true),
          mark: m => appendMark(output, 1, m),
          now: () => now,
        });
        return {exitCode: timedOut ? 143 : 0, signal: null, output: '', timedOut};
      },
    },
  });
  await runner.runIteration(1);
  return readFileSync(join(output, 'iteration-1.log'), 'utf-8').split('=== output ===')[0]!;
}

describe('the phases of a run', () => {
  test('a merged run records the seconds of its build, checks, verify and merge phases', async () => {
    const header = await runWith(w => {
      w.pass(100);
      w.push();
      w.pass(60);
      w.conclude();
      const from = w.now();
      w.pass(30);
      w.mark({step: 'verify', from, to: w.now(), pass: true});
      w.pass(5);
      w.merge();
      w.mark({step: 'merge', at: w.now()});
      w.pass(2);
    });
    expect(header).toContain('phases: build=100 checks=60 verify=30 merge=5\n');
    expect(header).not.toContain('at_deadline');
  });

  test('a run that never pushed records only its build phase', async () => {
    const header = await runWith(w => w.pass(40));
    expect(header).toContain('phases: build=40\n');
  });

  test('a run that ended at its time limit with a pull request open is marked at_deadline', async () => {
    const header = await runWith(w => {
      w.pass(100);
      w.push();
      w.pass(50);
    }, true);
    expect(header).toContain('at_deadline: true\n');
    expect(header).toContain('phases: build=100\n');
  });

  test('a verify the time limit cut off counts until the run ended', async () => {
    const header = await runWith(w => {
      w.pass(100);
      w.push();
      w.mark({step: 'verify-start', at: w.now()});
      w.pass(50);
    }, true);
    expect(header).toContain('phases: build=100 verify=50\n');
  });

  test('a run that ended at its time limit with no pull request is not marked', async () => {
    expect(await runWith(w => w.pass(10), true)).not.toContain('at_deadline');
  });
});
