import {describe, expect, test} from 'bun:test';

import {eventLine, terminalEvent} from '../loop';
import {awaitEventCommand, events} from './events';
import {fakeContext} from './fake-context.test';

const at = new Date('2000-01-02T03:04:05.000Z');
const log = [eventLine(terminalEvent('worker_denied', 1, 'issue-7', 'merge: refused', at)), eventLine(terminalEvent('owner_merged', 0, null, null, at))].join('');

function context(values: Record<string, unknown>, text = log, home = 'local') {
  return fakeContext({values, stateStore: {readEvents: () => text}, config: {state: {home}}});
}

describe('events', () => {
  test('prints one line per event, with the ticket and reason it has', () => {
    const c = context({});
    events.run(c.ctx);
    expect(c.out).toEqual([`${at.toISOString()} worker_denied issue-7: merge: refused\n${at.toISOString()} owner_merged`]);
  });

  test('--json prints the events', () => {
    const c = context({json: true});
    events.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '').map((e: {event: string}) => e.event)).toEqual(['worker_denied', 'owner_merged']);
  });
});

describe('await-event', () => {
  test('prints the first event past the ones seen', async () => {
    const c = context({seen: '1', timeout: '0'});
    await awaitEventCommand.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '').event).toBe('owner_merged');
    expect(c.codes).toEqual([]);
  });

  test('exits 2 when none arrives in time', async () => {
    const c = context({seen: '0', timeout: '0'}, '');
    await awaitEventCommand.run(c.ctx);
    expect([c.out, c.codes]).toEqual([[], [2]]);
  });

  test('an event already on the state branch is printed without waiting', async () => {
    const c = context({seen: '0', timeout: '0'}, log, 'branch');
    await awaitEventCommand.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '').event).toBe('worker_denied');
  });
});
