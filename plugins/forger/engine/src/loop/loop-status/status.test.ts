import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {memoryStateStore} from '../../adapters';
import {type BacklogData, backlogFrom} from '../../backlog';
import {mergeConfig} from '../../config';
import {eventLine, parseAllEvents, terminalEvent} from '../events';
import {AutomationRunner, type RunnerDeps} from '../runner';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const START = Date.parse('2030-05-01T10:00:00Z');
const MINUTE = 60_000;

interface Scene {
  parallelism?: number;
  /** The ticket's status at the start. */
  ticket?: 'not_started' | 'completed';
  offline?: boolean;
  dailyBudget?: number;
  deps?: Partial<RunnerDeps>;
}

/** A loop on one ticket whose worker takes ten minutes on the clock, with the texts its issue showed. */
function setup(o: Scene = {}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-status-'));
  dirs.push(root);
  const data: BacklogData = {features: {'issue-8': {priority: 'P1', status: o.ticket ?? 'not_started'}}};
  const config = mergeConfig({
    parallelism: o.parallelism ?? 1,
    model_by_priority: {P1: {model: 'standard', budget: 10}},
    limits: {pauseBetweenIterations: 0, pauseAfterFailure: 0, maxStallIterations: 99, ...(o.dailyBudget === undefined ? {} : {dailyBudget: o.dailyBudget})},
  });
  const store = memoryStateStore();
  store.appendEvent(eventLine(terminalEvent('merged', 1, 'issue-7', null, new Date(START - MINUTE))), new Date(START));
  const t = {now: START, shown: [] as {at: number; body: string}[], duringRun: undefined as string | undefined, label: false, tries: 0};
  const runner = new AutomationRunner(root, config, backlogFrom(() => data, config), {
    stateStore: store,
    agent: {
      run: async () => {
        t.duringRun = t.shown.at(-1)?.body;
        t.now += 10 * MINUTE;
        const ticket = data.features['issue-8'] as {status: string} | undefined;
        if (ticket) ticket.status = 'deferred';
        return {exitCode: 1, signal: null, output: '', timedOut: false};
      },
    },
    gitRunner: () => '',
    gitCapture: () => ({stdout: '', stderr: '', exitCode: 0}),
    folderMap: {roots: [], folders: []},
    now: () => t.now,
    sleep: async ms => {
      t.now += ms;
      await new Promise(r => setTimeout(r, 1));
    },
    haltTracker: {
      read: () => ({label: t.label, reason: null}),
      set: () => void (t.label = true),
      clear: () => void (t.label = false),
      writeStatus: body => {
        t.tries++;
        if (o.offline) throw new Error('offline');
        t.shown.push({at: t.now, body});
      },
    },
    terminal: {write: () => {}, clear: () => {}},
    ...o.deps,
  });
  return {t, runner, last: () => t.shown.at(-1)?.body ?? '', events: () => parseAllEvents(store.readEvents())};
}

describe('what the loop shows in its issue', () => {
  for (const parallelism of [1, 2]) {
    describe(`with ${parallelism} worker(s)`, () => {
      test('the status names the ticket when a run starts', async () => {
        const s = setup({parallelism});
        await s.runner.run(1, true);
        expect(s.t.duringRun).toContain('- Loop: running\n');
        expect(s.t.duringRun).toContain('- In flight: #8\n');
      });

      test('the status names the last merge when the loop is idle', async () => {
        const s = setup({parallelism, deps: {supervised: () => true}});
        await s.runner.run(1, true);
        expect(s.last()).toContain('- Loop: idle\n');
        expect(s.last()).toContain('- In flight: none\n');
        expect(s.last()).toContain(`- Last merge: #7, ${new Date(START - MINUTE).toISOString()}\n`);
        expect(s.last()).toMatch(/- Next check: 2030-05-01T10:1\d:\S+Z, then every 300 seconds\n/);
      });

      test('two writes are never less than a minute apart', async () => {
        const s = setup({parallelism});
        await s.runner.run(1, true);
        const times = s.t.shown.map(w => w.at);
        expect(times.length).toBeGreaterThan(1);
        for (const [i, at] of times.slice(1).entries()) expect(at - (times[i] as number)).toBeGreaterThanOrEqual(MINUTE);
      });

      test('a failed status write does not stop the loop', async () => {
        const s = setup({parallelism, offline: true});
        expect(await s.runner.run(1, true)).toBe(true);
        expect(s.t.tries).toBeGreaterThan(0);
        expect(s.t.duringRun).toBeUndefined();
        expect(s.events().map(e => e.event)).toContain('picked');
        expect(s.runner.statusReport().halted).toBe(false);
      });
    });
  }

  test('an idle loop that no supervisor holds says that nothing checks', async () => {
    const s = setup({deps: {supervised: () => false}});
    await s.runner.run(1, true);
    expect(s.last()).toContain('- Next check: none until an engine is started');
  });

  test('a supervisor lease that cannot be read leaves the next check out', async () => {
    const s = setup({deps: {supervised: () => { throw new Error('offline'); }}});
    await s.runner.run(1, true);
    expect(s.last()).toContain('- Loop: idle\n');
    expect(s.last()).not.toContain('Next check');
  });

  test('a loop whose every ticket is completed is idle too', async () => {
    const s = setup({ticket: 'completed', deps: {supervised: () => true}});
    await s.runner.run(1, true);
    expect(s.events().map(e => e.event)).toContain('completed');
    expect(s.last()).toContain('- Next check: ');
  });

  test('a loop at its daily limit shows when the next day starts', async () => {
    const s = setup({dailyBudget: 5});
    const stop = s.runner.run(1, true);
    await new Promise(r => setTimeout(r, 5));
    s.t.label = true;
    await stop;
    expect(s.t.shown[0]?.body).toContain('- Next check: 2030-05-02T00:00:00.000Z\n');
  });

  test('a halt and its end are shown', async () => {
    const s = setup();
    s.runner.halt('by hand');
    expect(s.last()).toContain('- Loop: halted\n');
    s.t.now += MINUTE;
    s.runner.clearHalt();
    expect(s.last()).toContain('- Loop: idle\n');
  });
});
