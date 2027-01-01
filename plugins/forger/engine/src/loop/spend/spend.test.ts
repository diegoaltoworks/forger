import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {memoryStateStore} from '../../adapters';
import {type BacklogData, backlogFrom} from '../../backlog';
import {mergeConfig} from '../../config';
import type {AgentRunner, AgentRunOptions} from '../../ports';
import {eventLine, parseAllEvents, terminalEvent, type EventExtra, type EventKind} from '../events';
import {AutomationRunner} from '../runner';
import {spentOn} from './ledger';
import {meterAgent} from './meter';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const EVENING = Date.parse('2030-05-01T23:58:00Z');
const DAY = '2030-05-01';

function write(store: ReturnType<typeof memoryStateStore>, kind: EventKind, extra: EventExtra): void {
  store.appendEvent(eventLine(terminalEvent(kind, 1, 'earlier', null, new Date(EVENING), extra)), new Date(EVENING));
}

function setup(o: {limit: number; spent?: number; parallelism?: number; tickets?: string[]}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-spend-'));
  dirs.push(root);
  const data: BacklogData = {
    features: Object.fromEntries((o.tickets ?? ['tk_a']).map(id => [id, {priority: 'P1', status: 'not_started', body: `## Knock-on\n\`${id}/x.ts\`\n`}])),
  };
  const config = mergeConfig({
    parallelism: o.parallelism ?? 1,
    model_by_priority: {P1: {model: 'standard', budget: 10}},
    limits: {dailyBudget: o.limit, pauseBetweenIterations: 0, pauseAfterFailure: 0, maxStallIterations: 99},
  });
  const store = memoryStateStore();
  if (o.spent !== undefined) {
    write(store, 'spend_started', {run: 'r0', session: 's0', budget_usd: 99});
    write(store, 'spend_settled', {run: 'r0', cost_usd: o.spent});
  }
  const clock = {now: EVENING};
  const startedAt: string[] = [];
  const agent: AgentRunner = {
    run: async (opts: AgentRunOptions) => {
      startedAt.push(new Date(clock.now).toISOString().slice(0, 10));
      const ticket = data.features[opts.env?.FORGER_TICKET ?? ''] as {status: string} | undefined;
      if (ticket) ticket.status = 'deferred';
      await new Promise(r => setTimeout(r, 10));
      return {exitCode: 1, signal: null, output: '', timedOut: false};
    },
  };
  let uuid = 0;
  const runner = new AutomationRunner(root, config, backlogFrom(() => data, config), {
    stateStore: store,
    agent: meterAgent(agent, {store, sessionCost: () => null, warn: () => {}, now: () => clock.now}),
    gitRunner: () => '',
    gitCapture: () => ({stdout: '', stderr: '', exitCode: 0}),
    folderMap: {roots: [], folders: []},
    uuid: () => `session-${uuid++}`,
    now: () => clock.now,
    sleep: async ms => {
      clock.now += ms;
      await new Promise(r => setTimeout(r, 1));
    },
    terminal: {write: () => {}, clear: () => {}},
  });
  const events = () => parseAllEvents(store.readEvents());
  return {runner, store, startedAt, events, limitEvents: () => events().filter(e => e.event === 'daily_limit')};
}

describe('the daily limit', () => {
  test('no worker starts when its budget does not fit in the day', async () => {
    const t = setup({limit: 20, spent: 10.01});
    expect(await t.runner.run(1)).toBe(true);
    await t.runner.run(1);
    expect(t.startedAt).toEqual([]);
    expect(t.limitEvents()).toHaveLength(1);
    expect(t.limitEvents()[0]?.reason).toContain('$10.01 of the $20 daily limit');
    expect(t.runner.statusReport().halted).toBe(false);
  });

  test('a budget that fits exactly starts', async () => {
    const t = setup({limit: 20, spent: 10});
    await t.runner.run(1);
    expect(t.startedAt).toEqual([DAY]);
    expect(t.limitEvents()).toEqual([]);
  });

  test('work continues on the next day without a command', async () => {
    const t = setup({limit: 20, spent: 15});
    await t.runner.run(1, true);
    expect(t.startedAt).toEqual(['2030-05-02']);
    expect(t.limitEvents()).toHaveLength(1);
    expect(t.runner.statusReport().halted).toBe(false);
  });

  test('workers side by side hold their budgets against the same day', async () => {
    const t = setup({limit: 15, parallelism: 2, tickets: ['tk_a', 'tk_b']});
    await t.runner.run(2);
    expect(t.startedAt).toEqual([DAY]);
    expect(t.limitEvents()).toHaveLength(1);
  });

  test('a continuous parallel loop starts the held ticket the next day', async () => {
    const t = setup({limit: 15, parallelism: 2, tickets: ['tk_a', 'tk_b']});
    await t.runner.run(1, true);
    expect(t.startedAt).toEqual([DAY, '2030-05-02']);
  });
});

describe('the cost of a run', () => {
  const opts = {sessionId: 's1', tier: {model: 'standard', budget: 10}} as AgentRunOptions;
  const answer = (spentUsd?: number): AgentRunner => ({run: async () => ({exitCode: 0, signal: null, output: '', timedOut: false, ...(spentUsd === undefined ? {} : {spentUsd})})});
  const run = async (sessionCost: number | null, spentUsd?: number, times = 1) => {
    const store = memoryStateStore();
    const metered = meterAgent(answer(spentUsd), {store, sessionCost: () => sessionCost, warn: () => {}, now: () => EVENING});
    for (let i = 0; i < times; i++) await metered.run(opts);
    return spentOn(parseAllEvents(store.readEvents()), DAY);
  };

  test('a run with no known cost counts at its full budget', async () => {
    expect(await run(null)).toBe(10);
  });

  test('what the harness reports is the cost', async () => {
    expect(await run(null, 2.5)).toBe(2.5);
  });

  test('a session read twice is counted once', async () => {
    expect(await run(4, undefined, 2)).toBe(4);
  });

  test('a run that never ended counts at its budget, and another day does not count it', async () => {
    const store = memoryStateStore();
    const hung = meterAgent({run: () => Promise.reject(new Error('gone'))}, {store, sessionCost: () => null, warn: () => {}, now: () => EVENING});
    await expect(hung.run(opts)).rejects.toThrow('gone');
    expect(spentOn(parseAllEvents(store.readEvents()), DAY)).toBe(10);
    expect(spentOn(parseAllEvents(store.readEvents()), '2030-05-02')).toBe(0);
  });
});

test('a daily budget that is not an amount above 0 is refused', () => {
  for (const dailyBudget of [0, -1, '20' as unknown as number]) expect(() => mergeConfig({limits: {dailyBudget}})).toThrow('limits.dailyBudget');
  expect(mergeConfig({}).limits.dailyBudget).toBeUndefined();
});
