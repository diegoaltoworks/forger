import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, writeFileSync} from 'fs';
import {join} from 'path';

import {findHarness} from '../adapters';
import {loadConfig} from '../config';
import {capturing, type CommandRunner} from '../ports';
import {halt, reset, run, watch} from './loop';
import {project, removeProjects, verifyContext, type Fake} from './verify-fake.test';

afterEach(removeProjects);

const title = process.title;
afterEach(() => {
  process.title = title;
});

interface Runner {
  endedBy?: string | null;
  started?: boolean;
  alive?: boolean;
}

/** A base branch that is `behind` commits behind its remote, whose fast-forward changes `changed`. */
const git = (behind: number, changed = '', merge?: () => string): CommandRunner => cmd => {
  if (cmd.startsWith('git rev-list')) return `${behind}\n`;
  if (cmd.startsWith('git branch --show-current')) return 'main\n';
  if (cmd.startsWith('git merge') && merge) return merge();
  if (cmd.startsWith('git diff --name-only')) return changed;
  return '';
};

function running(fake: Fake & {runner?: Runner; config?: Record<string, unknown>} = {}) {
  const runs: Array<[number, boolean]> = [];
  const commands: string[] = [];
  const inner = fake.run ?? git(0);
  const spy: CommandRunner = cmd => {
    commands.push(cmd);
    return inner(cmd);
  };
  const state = fake.runner ?? {};
  const runner = {
    statusReport: () => ({runner: {alive: state.alive ?? false}}),
    endedBy: state.endedBy ?? null,
    run: async (n: number, continuous: boolean) => {
      runs.push([n, continuous]);
      return state.started ?? true;
    },
  };
  const root = fake.root ?? project({allow_unguarded: true, ...fake.config});
  const c = verifyContext({...fake, root, run: spy, values: {iterations: '1', ...fake.values}, parts: {positionals: ['run'], runner, capture: () => capturing(spy), ...fake.parts}});
  return {...c, runs, commands};
}

describe('run', () => {
  test('runs the iterations asked for', async () => {
    const c = running({parts: {positionals: ['run', '3']}, values: {continuous: true}});
    await run.run(c.ctx);
    expect(c.runs).toEqual([[3, true]]);
    expect([c.out, c.err, c.codes]).toEqual([[], [], []]);
  });

  test('refuses a harness that cannot hold the worker to its rules', async () => {
    const harness = findHarness('claude');
    const {hooks} = harness;
    // Every shipped harness has hooks, so one stands in for a harness without them.
    Object.assign(harness, {hooks: null});
    try {
      const c = running({config: {allow_unguarded: false}});
      await run.run(c.ctx);
      expect(c.err.join('\n')).toStartWith('Not starting: the claude harness cannot refuse a tool call');
      expect([c.codes, c.runs]).toEqual([[1], []]);
    } finally {
      Object.assign(harness, {hooks});
    }
  });

  test('fast-forwards a base branch that is behind, then runs', async () => {
    const c = running({run: git(2, 'docs/a.md\n')});
    await run.run(c.ctx);
    expect(c.commands).toContain('git merge --ff-only origin/main');
    expect(c.runs).toEqual([[1, undefined as unknown as boolean]]);
  });

  test('a fast-forward git refuses stops the run with its reason', async () => {
    const c = running({
      run: git(2, '', () => {
        throw new Error('not possible to fast-forward');
      }),
    });
    await run.run(c.ctx);
    expect(c.err.join('\n')).toContain('Not starting: the fast-forward of main to origin/main failed');
    expect(c.err.join('\n')).toContain('not possible to fast-forward');
    expect([c.codes, c.runs]).toEqual([[1], []]);
  });

  test('a fast-forward that moves the plugin starts again and takes the code of that run', async () => {
    const root = project({allow_unguarded: true});
    const c = running({root, run: git(1, 'plugin/engine/a.ts\n'), deps: {restart: () => 7}, parts: {pluginRoot: `${root}/plugin`}});
    await run.run(c.ctx);
    expect(c.out).toEqual(['main moved the plugin the engine runs from; starting again on the new code']);
    expect([c.codes, c.runs]).toEqual([[7], []]);
  });

  test('a run that ends without finishing exits 1 with why', async () => {
    const c = running({runner: {endedBy: 'SIGTERM'}});
    await run.run(c.ctx);
    expect([c.err, c.codes]).toEqual([['The run ended without finishing: SIGTERM. See the event file.'], [1]]);
  });

  test('a second runner is not started', async () => {
    const c = running({runner: {started: false}});
    await run.run(c.ctx);
    expect([c.err, c.codes]).toEqual([['Another runner is already running; not starting a second one.'], [1]]);
  });
});

describe('reset and watch', () => {
  test('reset clears the state', async () => {
    let resets = 0;
    const c = verifyContext({parts: {runner: {resetState: () => void resets++}}});
    await reset.run(c.ctx);
    expect(resets).toBe(1);
  });

  test('watch with no repositories shows the live status', async () => {
    let watched = 0;
    const c = verifyContext({parts: {runner: {watch: async () => void watched++}}});
    await watch.run(c.ctx);
    expect([watched, c.codes]).toEqual([1, []]);
  });

  test('watch with repositories follows their events until the timeout', async () => {
    const root = project();
    const c = verifyContext({root, values: {repos: root, timeout: '0'}});
    await watch.run(c.ctx);
    expect([c.out, c.codes]).toEqual([[], [2]]);
  });
});

describe('halt --wait', () => {
  test('waits on the runner with the real pause, and exits 1 at the timeout', async () => {
    const root = project();
    const lock = join(root, loadConfig(root).paths.lock);
    mkdirSync(join(lock, '..'), {recursive: true});
    writeFileSync(lock, `${process.ppid}\n`);
    let clock = 0;
    const c = verifyContext({
      root,
      values: {wait: true, timeout: '1'},
      deps: {now: () => (clock += 600)},
      parts: {positionals: ['halt'], runner: {halt: () => {}}, stateStore: {readState: () => null, readEvents: () => ''}},
    });
    await halt.run(c.ctx);
    expect(c.err).toEqual([`Runner pid ${process.ppid} is still alive after 1s.`]);
    expect(c.codes).toEqual([1]);
  });
});
