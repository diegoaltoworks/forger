import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {type BacklogData, backlogFrom} from '../backlog';
import {memoryStateStore} from '../adapters';
import {mergeConfig, type WorkloopConfig} from '../config';
import type {AgentResult, Tracker} from '../ports';
import {parseAllEvents} from './events';
import {AutomationRunner, type RunnerDeps} from './runner';
import {defaultState} from './state';
import type {WorkspaceSandbox} from './worktree-workspace';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const fail: AgentResult = {exitCode: 1, signal: null, output: '', timedOut: false};
const open: BacklogData = {features: {a: {priority: 'P1', status: 'not_started', depends_on: []}}};
const done: BacklogData = {features: {a: {priority: 'P1', status: 'completed', depends_on: []}}};
const quick = {pauseBetweenIterations: 0, pauseAfterFailure: 0, killGraceSeconds: 0};

interface Private {
  iteration: {afterMerge: (iteration: number, ticket: string) => void; probeRunner?: unknown};
  tracker: Tracker;
  requeue: (ticket: string) => boolean;
  placeWorker: (ticket: string, abort: AbortSignal) => {keepWork: () => boolean; finish: (conflicted: boolean) => void};
  placeAfterWait: (ticket: string, error: string, abort: AbortSignal) => Promise<{cwd: string} | null>;
  continuous: boolean;
}
const inside = (runner: AutomationRunner): Private => runner as unknown as Private;

function setup(deps: Partial<RunnerDeps> = {}, o: {config?: WorkloopConfig; data?: BacklogData; read?: () => BacklogData; files?: Record<string, string>} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-surfaces-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'), {recursive: true});
  for (const [path, text] of Object.entries(o.files ?? {})) {
    mkdirSync(join(root, path, '..'), {recursive: true});
    writeFileSync(join(root, path), text);
  }
  const config = o.config ?? mergeConfig({limits: quick});
  const store = memoryStateStore();
  const out: string[] = [];
  let cleared = 0;
  const runner = new AutomationRunner(root, config, backlogFrom(o.read ?? (() => o.data ?? done), config), {
    stateStore: store,
    gitRunner: () => '',
    sleep: async () => {},
    terminal: {write: text => void out.push(text), clear: () => void cleared++},
    ...deps,
  });
  const events = () => parseAllEvents(store.readEvents());
  const save = (state: Partial<ReturnType<typeof defaultState>>) => store.writeState(JSON.stringify({...defaultState(), ...state}));
  return {runner, root, store, out, text: () => out.join('\n'), events, kinds: () => events().map(e => e.event), save, clears: () => cleared};
}

/** A timer that only runs when the test says so. */
function handTimer() {
  const timers: Array<{handler: () => void; ms: number; stopped: boolean}> = [];
  const every = (handler: () => void, ms: number) => {
    const timer = {handler, ms, stopped: false};
    timers.push(timer);
    return () => void (timer.stopped = true);
  };
  return {every, timers};
}

describe('watch mode', () => {
  function watching(read?: () => BacklogData) {
    const timer = handTimer();
    const signals = new Map<string, () => void>();
    const exits: number[] = [];
    const t = setup({repeat: timer.every, onSignal: (s, h) => void signals.set(s, h), exit: code => void exits.push(code)}, {...(read ? {read} : {data: open})});
    return {...t, timer, signals, exits};
  }

  test('draws the status at once and again on each redraw, with the last error and the completed tasks', () => {
    const t = watching();
    t.save({iteration: 4, last_error: 'gates were red', completed_tasks: ['issue-7']});
    void t.runner.watch();

    expect(t.clears()).toBe(1);
    expect(t.text()).toContain('| Iteration:   4');
    expect(t.text()).toContain('| Next:        a');
    expect(t.text()).toContain('Last error: gates were red');
    expect(t.text()).toContain('  - issue-7');
    expect(t.timer.timers[0]!.ms).toBe(2000);

    t.save({iteration: 5});
    t.timer.timers[0]!.handler();
    expect(t.clears()).toBe(2);
    expect(t.out.findLast(l => l.includes('Iteration:'))).toContain('| Iteration:   5');
  });

  test('says when the backlog could not be read again', () => {
    let broken = false;
    const t = watching(() => {
      if (broken) throw new Error('tracker down');
      return open;
    });
    void t.runner.watch();
    broken = true;
    for (let i = 0; i < 30; i++) t.timer.timers[0]!.handler();
    expect(t.out.filter(l => l.includes('Backlog not refreshed: tracker down'))).toHaveLength(1);
  });

  test('an interrupt stops the redraws and exits with 0', () => {
    const t = watching();
    void t.runner.watch();
    t.signals.get('SIGINT')!();
    expect(t.timer.timers[0]!.stopped).toBe(true);
    expect(t.text()).toContain('Exiting watch mode');
    expect(t.exits).toEqual([0]);
  });

  test('with nothing injected it uses the console, a real interval and the process', () => {
    const handlers: Array<() => void> = [];
    const log = spyOn(console, 'log').mockImplementation(() => {});
    const clear = spyOn(console, 'clear').mockImplementation(() => {});
    const on = spyOn(process, 'on').mockImplementation(((_s: string, h: () => void) => (handlers.push(h), process)) as never);
    const exit = spyOn(process, 'exit').mockImplementation((() => {}) as never);
    try {
      const t = setup({terminal: undefined}, {data: open});
      void t.runner.watch();
      handlers.at(-1)!();
      expect(clear).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(0);
      expect(log.mock.calls.flat().join('\n')).toContain('Exiting watch mode');
    } finally {
      for (const spy of [log, clear, on, exit]) spy.mockRestore();
    }
  });
});

describe('the lease timer', () => {
  const held = {ok: false, reason: 'held', holder: 'm-0123456789abcdef:1:ab', expiresAt: '2026-01-01T00:15:00.000Z'} as const;

  test('renews at a third of the TTL, and a lease taken by another engine stops the loop before a worker starts', async () => {
    const timer = handTimer();
    let workers = 0;
    let claims = 0;
    const t = setup(
      {repeat: timer.every, lease: {self: 'a', host: 'h', ttlSeconds: 900}, agent: {run: async () => (workers++, fail)}},
      {
        read: () => {
          timer.timers[0]?.handler();
          timer.timers[0]?.handler();
          return open;
        },
      }
    );
    const real = t.store.claimLease.bind(t.store);
    t.store.claimLease = o => (claims++ === 0 ? real(o) : held);

    await t.runner.run(1);

    expect(timer.timers[0]!.ms).toBe(300_000);
    expect(timer.timers[0]!.stopped).toBe(true);
    expect(claims).toBe(2);
    expect(workers).toBe(0);
    expect(t.text()).toContain('held by m-0123456789abcdef:1:ab until 2026-01-01T00:15:00.000Z. Stopping.');
  });

  test('a lease lost while parallel workers run aborts them', async () => {
    const timer = handTimer();
    let aborted = false;
    const config = mergeConfig({parallelism: 2, limits: quick});
    let claims = 0;
    const t = setup(
      {
        repeat: timer.every,
        lease: {self: 'a', host: 'h', ttlSeconds: 900},
        sandbox: sandbox(() => ({ok: true, path: '/nowhere', reused: false, restarted: false})),
        folderMap: {roots: [], folders: []},
        sleep: () => new Promise(r => setTimeout(r, 1)),
      },
      {config, data: open}
    );
    const real = t.store.claimLease.bind(t.store);
    let taken = false;
    t.store.claimLease = o => (claims++, taken ? held : real(o));
    t.runner.runIteration = (_n, _stall, placement) =>
      new Promise(resolve => {
        placement!.abort!.addEventListener('abort', () => {
          aborted = true;
          resolve(false);
        });
        taken = true;
        timer.timers[0]!.handler();
      });

    await t.runner.run(1);
    expect(aborted).toBe(true);
    expect(claims).toBeGreaterThan(1);
  });
});

function sandbox(prepare: () => object, extra: Partial<WorkspaceSandbox> = {}): WorkspaceSandbox {
  return {prepare, cleanup: () => null, ...extra} as unknown as WorkspaceSandbox;
}

describe('failures of the event log and the lease', () => {
  test('a terminal event that cannot be written is logged and the run still ends', async () => {
    const t = setup({lease: {self: 'a', host: 'h', ttlSeconds: 900}});
    t.store.claimLease = () => ({ok: false, reason: 'held', holder: 'other', expiresAt: 'later'});
    t.store.appendEvent = () => {
      throw new Error('disk full');
    };
    expect(await t.runner.run(1)).toBe(false);
    expect(t.runner.endedBy).toBe('lease_held');
    expect(t.text()).toContain('Could not write the lease_held event: disk full');
  });

  test('an event is stamped with the injected clock', () => {
    const t = setup({now: () => Date.parse('2026-03-04T05:06:07Z')});
    t.runner.halt('stop here');
    expect(t.events()[0]!.at).toBe('2026-03-04T05:06:07.000Z');
  });

  test('an engine hash that cannot be taken is logged and the run goes on', async () => {
    const t = setup({pluginRoot: '/no/such/plugin'});
    expect(await t.runner.run(1)).toBe(true);
    expect(t.text()).toContain("The engine's hash was not recorded:");
  });
});

describe('after a merge', () => {
  const github = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent'}});
  const files = {
    '.forger/structure.json': JSON.stringify({review: {every_merged: 1}}),
    '.forger/safety.json': JSON.stringify({migration_paths: ['**/migrations/**'], data_test_paths: ['**/*.test.*'], sensitive_paths: [], guard_paths: [], audit_command: 'true', access_review: {every_merged: 1}}),
    '.forger/templates/structure-review.md': 'Review the structure.',
    '.forger/templates/access-review.md': 'Review the access.',
  };
  const merged = JSON.stringify({event: 'merged', at: '2026-01-01T00:00:00.000Z', iteration: 1, ticket: 'issue-7', reason: null});

  function afterMergeSetup(extraEvents: string[] = [], tracker: Partial<Tracker> = {}, extraFiles: Record<string, string> = files) {
    const t = setup({}, {config: github, files: extraFiles});
    const filed: string[] = [];
    Object.assign(inside(t.runner).tracker, {
      list: () => [],
      apply: (write: {title?: string}) => void filed.push(write.title ?? ''),
      ...tracker,
    });
    for (const line of [...extraEvents, merged]) t.store.appendEvent(`${line}\n`, new Date(0));
    return {...t, filed};
  }

  test('files each review that is due and records it', () => {
    const t = afterMergeSetup();
    inside(t.runner).iteration.afterMerge(2, 'issue-7');
    expect(t.filed).toHaveLength(2);
    expect(t.kinds()).toContain('structure_review_filed');
    expect(t.kinds()).toContain('access_review_filed');
  });

  test('records why open tickets of the last review hold the next one back', () => {
    const last = JSON.stringify({event: 'structure_tickets_filed', at: '2026-01-01T00:00:00.000Z', iteration: 1, ticket: 'issue-3', reason: 'filed', filed: [3]});
    const t = afterMergeSetup([last], {ticketFacts: () => new Map([[3, {closed: false}]]) as never, title: () => 'Split a folder'}, {
      ...files,
      '.forger/structure.json': JSON.stringify({review: {every_merged: 1, warnings_over: 1}}),
    });
    // One merge since the last review reaches the threshold and is below the bound that ends a hold.
    inside(t.runner).iteration.afterMerge(2, 'issue-7');
    expect(t.kinds()).toContain('structure_review_held');
    expect(t.text()).toContain('no structure review filed');
  });

  test('a review, a drafted ticket and a delivery that fail are each logged and do not throw', () => {
    const t = afterMergeSetup([], {
      list: () => {
        throw new Error('tracker down');
      },
    });
    mkdirSync(join(t.root, '.forger', 'deliver.json'));
    inside(t.runner).iteration.probeRunner = () => ({stdout: '', stderr: '', exitCode: 0});
    const read = t.store.readEvents.bind(t.store);
    let reads = 0;
    t.store.readEvents = () => {
      if (reads++ === 0) throw new Error('log unreadable');
      return read();
    };
    inside(t.runner).iteration.afterMerge(2, 'issue-7');
    expect(t.text()).toContain('Could not file the drafted tickets of issue-7: log unreadable');
    expect(t.text()).toContain('is due: tracker down');
    expect(t.text()).toContain('Delivery could not run:');
  });
});

describe('after a merge, a delivery that goes wrong', () => {
  function delivering(config: object) {
    const t = setup({}, {files: {'.forger/deliver.json': JSON.stringify(config)}});
    inside(t.runner).iteration.probeRunner = () => ({stdout: '', stderr: 'boom', exitCode: 1});
    Object.assign(inside(t.runner).tracker, {list: () => [], apply: () => {}});
    inside(t.runner).iteration.afterMerge(1, 'issue-7');
    return t;
  }

  test('says why a delivery that is not set up was skipped', () => {
    expect(delivering({}).text()).toContain('Delivery skipped');
  });

  test('halts the loop when the rollback fails too', () => {
    const t = delivering({deploy: 'ship', check: 'smoke', rollback: 'revert'});
    expect(t.kinds()).toContain('rollback_failed');
    expect(t.runner.haltTexts().join()).toContain('The rollback after a failed delivery failed');
  });
});

describe('tickets held because CI never started', () => {
  test('a run that cannot be rerun is logged and the ticket stays held', async () => {
    const rollup = [{__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/10/job/20'}];
    const t = setup({
      gitRunner: cmd => {
        if (cmd.startsWith('gh pr view')) return JSON.stringify({state: 'OPEN', statusCheckRollup: rollup});
        if (cmd.includes('/annotations')) return JSON.stringify([{message: 'The job was not started'}]);
        if (cmd.startsWith('gh api')) return JSON.stringify({steps: []});
        if (cmd.startsWith('gh run rerun')) throw new Error('HTTP 403');
        return '';
      },
    });
    t.save({set_aside_tasks: [{ticket: 'issue-1', reason: 'CI did not run', ciPr: 2}] as never});
    await (t.runner as unknown as {releaseCiRuns: () => Promise<void>}).releaseCiRuns();
    expect(t.text()).toContain('Could not rerun the Actions run 10: HTTP 403');
    expect(JSON.parse(t.store.readState()!).set_aside_tasks[0].ciPr).toBe(2);
  });
});

describe('halts', () => {
  test('a halt the engine recovered is recorded as recovered and its counters are cleared', () => {
    const t = setup();
    t.save({consecutive_failures: 3});
    t.runner.halt('stalled');
    expect(t.runner.haltTexts().join()).toContain('stalled');
    t.runner.recoverHalt('the PR merged');
    expect(t.kinds()).toEqual(['halted', 'recovered']);
    expect(t.events()[1]!.reason).toBe('the PR merged');
    expect(t.runner.haltTexts()).toEqual([]);
    expect(JSON.parse(t.store.readState()!).consecutive_failures).toBe(0);
  });

  test('a reset puts the state back to its start', () => {
    const t = setup();
    t.save({iteration: 9});
    t.runner.resetState();
    expect(t.runner.statusReport().iteration).toBe(0);
    expect(t.text()).toContain('State reset complete');
  });

  for (const parallelism of [1, 2]) {
    test(`a halted loop starts no worker at parallelism ${parallelism}`, async () => {
      let workers = 0;
      const t = setup({agent: {run: async () => (workers++, fail)}}, {config: mergeConfig({parallelism, limits: quick}), data: open});
      t.runner.halt('broken');
      await t.runner.run(1);
      expect(t.text()).toContain('Automation is HALTED');

      const s = setup({agent: {run: async () => (workers++, fail)}}, {config: mergeConfig({parallelism, limits: quick}), data: open});
      s.save({status: 'halted'});
      await s.runner.run(1);
      expect(s.text()).toContain('Automation status is halted');
      expect(workers).toBe(0);
    });
  }

  test('an iteration that merges is counted as completed', async () => {
    const t = setup({}, {data: open});
    t.runner.runIteration = async () => true;
    await t.runner.run(2);
    expect(t.text()).toContain('Completed 2 iterations');
  });
});

describe('the status display', () => {
  test('names a run in flight with a dead pid and a worker with no engine', () => {
    const t = setup({isAlive: pid => pid === 111});
    const run = (ticket: string | null, pid: number | null) => ({ticket, pid, session_id: 's', snapshot: null, started_at: '2026-01-01T00:00:00Z'});
    t.save({in_flight: [run('issue-1', 222), run('issue-2', 111), run(null, null)] as never, completed_tasks: ['issue-9']});
    t.runner.showStatus();
    expect(t.text()).toContain('In flight: issue-1 (pid 222) - stale');
    expect(t.text()).toContain('In flight: no ticket (pid unknown)');
    expect(t.text()).toContain('Worker with no engine: issue-2 (pid 111)');
    expect(t.text()).toContain('Completed tasks: issue-9');
  });
});

describe('returning a set-aside ticket to the queue', () => {
  const github = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent'}});

  test('undoes the hand-over, leaves a ticket the owner took back, and holds one the tracker cannot answer for', () => {
    const t = setup({}, {config: github});
    const writes: unknown[] = [];
    const tracker = inside(t.runner).tracker;
    Object.assign(tracker, {labels: () => ['needs-human'], apply: (w: unknown) => void writes.push(w)});
    expect(inside(t.runner).requeue('issue-7')).toBe(true);
    expect(writes.length).toBeGreaterThan(0);

    const before = writes.length;
    tracker.labels = () => [];
    expect(inside(t.runner).requeue('issue-7')).toBe(true);
    expect(writes).toHaveLength(before);

    tracker.labels = () => {
      throw new Error('tracker down');
    };
    expect(inside(t.runner).requeue('issue-7')).toBe(false);
    expect(t.text()).toContain('issue-7 stays set aside: tracker down');
  });
});

describe('parallel workers', () => {
  const parallel = mergeConfig({parallelism: 2, limits: quick});
  const ready = {ok: true, path: '/nowhere', reused: false, restarted: false} as const;
  const tickets: BacklogData = {
    features: {
      one: {priority: 'P1', status: 'not_started', body: '## Knock-on\n`src/a/x.ts`\n'},
      two: {priority: 'P1', status: 'not_started', body: '## Knock-on\n`src/a/y.ts`\n'},
    },
  };

  test('the folder map of the architecture file keeps two tickets of one folder apart', async () => {
    const t = setup(
      {sandbox: sandbox(() => ready), sleep: () => new Promise(r => setTimeout(r, 1))},
      {config: parallel, data: tickets, files: {'.forger/architecture.json': JSON.stringify({modules: {paths: ['src/*', 'gone/*']}}), 'src/a/x.ts': ''}}
    );
    let live = 0;
    let peak = 0;
    t.runner.runIteration = async () => {
      peak = Math.max(peak, ++live);
      await new Promise(r => setTimeout(r, 10));
      live--;
      return true;
    };
    await t.runner.run(2);
    expect(peak).toBe(1);
  });

  test('a worker that throws is logged against its ticket', async () => {
    const t = setup({sandbox: sandbox(() => ready), folderMap: {roots: [], folders: []}}, {config: parallel, data: open});
    t.runner.runIteration = async () => {
      throw new Error('spawn failed');
    };
    await t.runner.run(1);
    expect(t.text()).toContain('Worker for a failed: spawn failed');
  });

  test('a backlog that cannot be read after a worker ends the run as runner_gone', async () => {
    let broken = false;
    const t = setup(
      {sandbox: sandbox(() => ready), folderMap: {roots: [], folders: []}, sleep: () => new Promise(r => setTimeout(r, 50))},
      {
        config: parallel,
        read: () => {
          if (broken) throw new Error('bad backlog');
          return open;
        },
      }
    );
    t.runner.runIteration = async () => (broken = true);
    await expect(t.runner.run(1)).rejects.toThrow('bad backlog');
    expect(t.kinds()).toContain('runner_gone');
  });

  test('uncommitted work that cannot be kept leaves the worktree in place', () => {
    const cleanups: boolean[] = [];
    const t = setup({
      sandbox: sandbox(() => ready, {
        keep: () => ({kept: false, error: 'index is locked'}),
        cleanup: (_o, conflicted) => (cleanups.push(conflicted), 'busy'),
      }),
    });
    const placed = inside(t.runner).placeWorker('one', new AbortController().signal);
    expect(placed.keepWork()).toBe(false);
    placed.finish(false);
    expect(cleanups).toEqual([]);
    placed.finish(true);
    expect(cleanups).toEqual([true]);
    expect(t.text()).toContain('Could not keep the uncommitted work of one on its branch: index is locked');
    expect(t.text()).toContain('Could not remove the worktree for one: busy');
  });

  test('a continuous run waits for the remote, then places the worker', async () => {
    let tries = 0;
    const t = setup({sandbox: sandbox(() => (tries++ === 0 ? {ok: false, error: 'no route', unreachable: true} : ready))});
    inside(t.runner).continuous = true;
    const placed = await inside(t.runner).placeAfterWait('one', 'no route', new AbortController().signal);
    expect(placed?.cwd).toBe('/nowhere');
    expect(t.kinds()).toEqual(['waiting']);
  });

  test('a worktree that fails for another reason after the wait halts the loop', async () => {
    const t = setup({sandbox: sandbox(() => ({ok: false, error: 'disk full', unreachable: false}))});
    expect(await inside(t.runner).placeAfterWait('one', 'no route', new AbortController().signal)).toBe(null);
    expect(readFileSync(join(t.root, '.forger', 'HALT'), 'utf-8')).toContain('disk full');
  });
});

describe('a runner with nothing but its required ports', () => {
  test('waits on a real timer after a failed iteration', async () => {
    const t = setup({sleep: undefined}, {config: mergeConfig({limits: {pauseBetweenIterations: 1, pauseAfterFailure: 1}}), data: open});
    t.runner.runIteration = async () => false;
    await t.runner.run(1);
    expect(t.text()).toContain('Completed 0 iterations');
  });

  test('refuses to run an iteration for want of an agent', async () => {
    const t = setup({sleep: undefined}, {config: mergeConfig({limits: {pauseBetweenIterations: 0, pauseAfterFailure: 1}}), data: open});
    await expect(t.runner.run(1)).rejects.toThrow('no agent runner was given');
    expect(t.kinds()).toContain('runner_gone');
  });
});

describe('free worker slots', () => {
  const ticket = (body: string) => ({priority: 'P1', status: 'not_started' as const, depends_on: [], body});
  const touching = (path: string) => ticket(`## Knock-on\n- \`${path}\`\n`);
  const data: BacklogData = {features: {a: touching('src/a.ts'), b: touching('src/a.ts'), c: ticket('no section')}};
  const running = {ticket: 'a', pid: 7, session_id: 's', started_at: '2026-01-01T00:00:00.000Z', snapshot: null};

  function looking(parallelism: number, o: {data?: BacklogData; dailyBudget?: number; setAside?: boolean} = {}) {
    const limits = o.dailyBudget === undefined ? quick : {...quick, dailyBudget: o.dailyBudget};
    const t = setup({pid: 5, isAlive: () => true}, {config: mergeConfig({parallelism, limits}), data: o.data ?? data, files: {[mergeConfig({}).paths.lock]: '5'}});
    const aside = {ticket: 'b', reason: 'x', iteration: 1, footprint: {paths: ['src/b.ts'], modules: []}, kind: 'ticket' as const};
    t.save({in_flight: [running], ...(o.setAside ? {set_aside_tasks: [aside]} : {})});
    return t;
  }

  test('status names the reason for a free worker slot', () => {
    const t = looking(2);
    expect(t.runner.statusReport().free_slots).toEqual({
      free: 1,
      held: [
        {ticket: 'b', reason: 'same-path', other: 'a'},
        {ticket: 'c', reason: 'unknown-footprint', other: 'a'},
      ],
    });
    t.runner.showStatus();
    expect(t.text()).toContain('b waits: same-path with a');
    expect(t.text()).toContain('c waits: unknown-footprint with a');
  });

  test('a set-aside ticket and the daily limit are reasons too', () => {
    const disjoint: BacklogData = {features: {a: touching('src/a.ts'), b: touching('src/b.ts'), d: touching('src/d.ts'), e: touching('src/b.ts')}};
    const t = looking(2, {data: disjoint, dailyBudget: 0.01, setAside: true});
    expect(t.runner.statusReport().free_slots?.held).toEqual([
      {ticket: 'b', reason: 'set-aside', other: null},
      {ticket: 'd', reason: 'daily-limit', other: null},
      {ticket: 'e', reason: 'set-aside', other: null},
    ]);
  });

  test('says when no other ticket is workable, and nothing when the slots are taken', () => {
    const alone = looking(2, {data: {features: {a: touching('src/a.ts')}}});
    alone.runner.showStatus();
    expect(alone.text()).toContain('Free worker slots: 1 - no other workable ticket');
    expect(looking(2, {data: {features: {a: touching('src/a.ts'), b: touching('src/b.ts')}}}).runner.statusReport().free_slots).toBeNull();
    expect(looking(1).runner.statusReport().free_slots).toBeNull();
  });
});
