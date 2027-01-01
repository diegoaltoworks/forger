import {describe, expect, test} from 'bun:test';

import {STATUS_INTERVAL_MS, StatusPublisher} from './publisher';

function setup() {
  const s = {text: 'a', now: 0, written: [] as string[], warned: [] as string[], slept: [] as number[], failing: false, timers: [] as {handler: () => void; ms: number}[]};
  const publisher = new StatusPublisher({
    render: () => {
      if (s.text === 'unreadable') throw 'no state';
      return s.text;
    },
    write: body => {
      if (s.failing) throw new Error('offline');
      s.written.push(body.split('\n')[0] as string);
    },
    now: () => s.now,
    sleep: async ms => {
      s.slept.push(ms);
      s.now += ms;
    },
    warn: m => void s.warned.push(m),
    later: (handler, ms) => {
      const timer = {handler, ms};
      s.timers.push(timer);
      return () => void (s.timers = s.timers.filter(t => t !== timer));
    },
  });
  const show = (text: string): void => {
    s.text = text;
    publisher.publish();
  };
  const elapse = (ms: number): void => {
    s.now += ms;
    for (const t of s.timers.splice(0)) t.handler();
  };
  return {s, publisher, show, elapse};
}

describe('the status writer', () => {
  test('an unchanged status is not written again', () => {
    const {s, show} = setup();
    show('a');
    s.now += 2 * STATUS_INTERVAL_MS;
    show('a');
    expect(s.written).toEqual(['a']);
  });

  test('changes inside a minute are written once, when it ends, as the facts are then', () => {
    const {s, show, elapse} = setup();
    show('a');
    s.now += 10_000;
    show('b');
    show('c');
    expect(s.written).toEqual(['a']);
    expect(s.timers.map(t => t.ms)).toEqual([STATUS_INTERVAL_MS - 10_000]);
    elapse(STATUS_INTERVAL_MS - 10_000);
    expect(s.written).toEqual(['a', 'c']);
    expect(s.timers).toEqual([]);
  });

  test('a write that failed is warned about and tried again a minute later', () => {
    const {s, show, elapse} = setup();
    s.failing = true;
    show('a');
    expect(s.warned).toEqual(["The loop's issue does not show the status: offline"]);
    s.failing = false;
    elapse(STATUS_INTERVAL_MS);
    expect(s.written).toEqual(['a']);
  });

  test('facts that cannot be read are warned about and nothing is written', () => {
    const {s, show} = setup();
    show('unreadable');
    expect(s.written).toEqual([]);
    expect(s.warned).toEqual(["The loop's issue does not show the status: no state"]);
  });

  test('at the end, what still waits is written once its minute is over', async () => {
    const {s, publisher, show} = setup();
    show('a');
    show('b');
    await publisher.finish();
    expect(s.slept).toEqual([STATUS_INTERVAL_MS]);
    expect(s.written).toEqual(['a', 'b']);
    expect(s.timers).toEqual([]);
  });

  test('at the end, nothing is waited for when nothing waits or the text is back to what is shown', async () => {
    const {s, publisher, show} = setup();
    show('a');
    await publisher.finish();
    show('b');
    s.text = 'a';
    await publisher.finish();
    expect(s.slept).toEqual([]);
    expect(s.written).toEqual(['a']);
  });

  test('at the end, an engine that took the loop meanwhile keeps its own status', async () => {
    const {s, publisher, show} = setup();
    show('a');
    show('b');
    await publisher.finish(() => true);
    expect(s.written).toEqual(['a']);
  });

  test('a failed last write is not waited for again', async () => {
    const {s, publisher, show} = setup();
    show('a');
    show('b');
    s.failing = true;
    await publisher.finish();
    expect(s.timers).toEqual([]);
    expect(s.warned).toHaveLength(1);
  });
});
