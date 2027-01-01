import {describe, expect, test} from 'bun:test';

import {terminalEvent, type EventExtra, type EventKind} from '../../loop';
import {RESUMED_ITEM, RESUMED_TEXT, resumedUntold, tellResumed} from './resumed';

const events = (...list: (EventKind | [EventKind, EventExtra])[]) => list.map(e => (typeof e === 'string' ? terminalEvent(e, 1, null, null) : terminalEvent(e[0], 1, null, null, new Date(), e[1])));
const told = (item: string): [EventKind, EventExtra] => ['owner_told', {item}];

describe('the line that closes a halt', () => {
  test.each<[string, (EventKind | [EventKind, EventExtra])[], boolean]>([
    ['there was never a halt', ['picked', 'merged'], false],
    ['the halt stands', ['halted', told('halt')], false],
    ['the halt was cleared', ['halted', told('halt'), 'halt_cleared'], true],
    ['the engine recovered it', ['stalled', 'recovered'], true],
    ['a label set by hand was removed and the loop picked again', [told('halt'), 'picked'], true],
    ['it was said already', ['halted', 'halt_cleared', told(RESUMED_ITEM), 'picked'], false],
    ['a later halt ended too', ['halted', 'halt_cleared', told(RESUMED_ITEM), 'halted', 'halt_cleared'], true],
    ['a run only timed out', ['timed_out', 'picked'], false],
  ])('%s', (_name, list, expected) => {
    expect(resumedUntold(events(...list))).toBe(expected);
  });

  test('a comment that cannot be written is not recorded, so the next tick says it', () => {
    const warned: string[] = [];
    let recorded = 0;
    const t = {events: events('halted', 'halt_cleared'), warn: (m: string) => void warned.push(m), record: () => void recorded++};
    tellResumed({...t, comment: () => { throw new Error('offline'); }});
    tellResumed({...t, comment: () => { throw 'offline'; }});
    tellResumed({...t, comment: null});
    expect(recorded).toBe(0);
    expect(warned).toHaveLength(2);
    const sent: string[] = [];
    tellResumed({...t, comment: text => void sent.push(text)});
    expect(sent).toEqual([RESUMED_TEXT]);
    expect(recorded).toBe(1);
  });
});
