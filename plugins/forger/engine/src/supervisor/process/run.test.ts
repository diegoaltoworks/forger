import {describe, expect, test} from 'bun:test';

import {terminalEvent, type TerminalEvent} from '../../loop';
import type {LeaseClaim} from '../../ports';
import {superviseLoops, type SupervisedLoop} from './run';
import type {LoopTick} from './tick';

const taken: LeaseClaim = {ok: true, action: 'acquire'} as LeaseClaim;
const held: LeaseClaim = {ok: false, reason: 'held', holder: 'other', expiresAt: 'later'};
const quiet: LoopTick = {repo: 'app', done: [], queued: [], error: null};
const merged = (n: number): TerminalEvent => terminalEvent('merged', n, `issue-${n}`, null);

/** Runs the supervisor on a clock that only moves when it sleeps, for `steps` sleeps. */
async function supervise(loop: Partial<SupervisedLoop>, steps = 3, o: {renewMs?: number; stepMs?: number} = {}) {
  let now = 0;
  let slept = 0;
  const notes: string[] = [];
  const reports: LoopTick[] = [];
  const sleeps: number[] = [];
  let ticks = 0;
  let released = 0;
  const ended = await superviseLoops({
    loops: [{
      name: 'app',
      events: () => [],
      pollMs: 1000,
      intervalMs: 3_600_000,
      claim: () => taken,
      release: () => void released++,
      tick: () => (ticks++, quiet),
      ...loop,
    }],
    now: () => now,
    sleep: async ms => {
      sleeps.push(ms);
      now += ms;
      slept++;
    },
    stopped: () => slept >= steps,
    renewMs: o.renewMs ?? 3_600_000,
    ...(o.stepMs === undefined ? {} : {stepMs: o.stepMs}),
    report: r => void reports.push(r),
    note: (_repo, message) => void notes.push(message),
  });
  return {ended, notes, reports, sleeps, ticks, released};
}

describe('the long-running supervisor', () => {
  test('ticks at the start, waits a second between looks and releases the lease when told to stop', async () => {
    const r = await supervise({});
    expect(r).toMatchObject({ended: true, ticks: 1, released: 1, sleeps: [1000, 1000, 1000]});
    expect(r.notes).toEqual(['released the lease']);
  });

  test('an event that lands wakes the tick before its interval', async () => {
    let reads = 0;
    const r = await supervise({events: () => (reads++ < 2 ? [merged(1)] : [merged(1), merged(2)])}, 4);
    expect(r.ticks).toBe(2);
  });

  test('a loop another supervisor holds is left out, and with no loop left it ends with false', async () => {
    const r = await supervise({claim: () => held});
    expect(r).toMatchObject({ended: false, ticks: 0, released: 0});
    expect(r.notes).toEqual(['left out: a supervisor already holds it, other until later']);
  });

  test('a lease another supervisor takes at a renewal drops the loop', async () => {
    let claims = 0;
    const r = await supervise({claim: () => (claims++ === 0 ? taken : held)}, 5, {renewMs: 2000, stepMs: 2000});
    expect(r).toMatchObject({ended: false, ticks: 1, released: 0});
  });

  for (const [what, claim, note] of [
    ['cannot be claimed', () => { throw new Error('remote down'); }, 'the lease could not be claimed: remote down'],
    ['cannot be written', () => ({ok: false, reason: 'lost'}) as LeaseClaim, 'the lease could not be written; no step is taken until it is'],
  ] as const) {
    test(`a lease that ${what} takes no step and is said once`, async () => {
      const r = await supervise({claim}, 4, {renewMs: 1000});
      expect(r.ticks).toBe(0);
      expect(r.notes.filter(n => n === note)).toHaveLength(1);
    });
  }

  test('events that cannot be read are said once, and the interval still ticks', async () => {
    const r = await supervise({
      events: () => {
        throw 'no events file';
      },
      intervalMs: 2000,
    }, 4);
    expect(r.notes.filter(n => n.startsWith('the events could not be read'))).toEqual(['the events could not be read: no events file']);
    expect(r.ticks).toBe(2);
  });

  test('a queued item and an error already reported are not reported again', async () => {
    const item = {kind: 'halt', ticket: null, text: 'broken'} as const;
    const r = await supervise({tick: () => ({...quiet, queued: [item], error: 'gh is down'}), intervalMs: 1000}, 3);
    expect(r.reports).toEqual([{...quiet, queued: [item], error: 'gh is down'}]);
  });

  test('a lease that cannot be released is said', async () => {
    const r = await supervise({
      release: () => {
        throw new Error('push refused');
      },
    });
    expect(r.notes).toEqual(['the lease could not be released: push refused']);
  });
});
