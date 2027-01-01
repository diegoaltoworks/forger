import {describe, expect, test} from 'bun:test';

import {terminalEvent} from '../../loop';
import {tellOwner, type Telling} from './tell';
import type {QueuedItem} from './tick';

const halt: QueuedItem = {kind: 'halt', ticket: 'issue-1', text: 'broken'};
const parked: QueuedItem = {kind: 'set_aside', ticket: 'issue-2', text: 'needs a decision'};

function telling(over: Partial<Telling>) {
  const recorded: QueuedItem[] = [];
  const warnings: string[] = [];
  tellOwner({
    items: [halt, parked],
    events: [],
    now: new Date('2026-01-01T00:00:00Z'),
    digestMinutes: 60,
    digest: () => 'digest',
    comment: null,
    notify: null,
    record: item => void recorded.push(item),
    warn: message => void warnings.push(message),
    ...over,
  });
  return {recorded, warnings};
}

describe('telling the owner', () => {
  test('a notify command that cannot run is warned about, and nothing counts as told', () => {
    const r = telling({
      notify: () => {
        throw new Error('no such command');
      },
    });
    expect(r.recorded).toEqual([]);
    expect(r.warnings).toContain('supervise.notify_command failed: no such command');
  });

  test('a digest that cannot be written leaves its items untold, and the urgent ones still go', () => {
    const sent: string[] = [];
    const r = telling({
      comment: text => void sent.push(text),
      digest: () => {
        throw 'no facts';
      },
    });
    expect(sent).toEqual(['halt issue-1 - broken']);
    expect(r.recorded).toEqual([halt]);
    expect(r.warnings).toEqual(['the digest could not be written: no facts']);
  });

  test('an item with no ticket is not told again while its text is on record', () => {
    const item: QueuedItem = {kind: 'restart_limit', ticket: null, text: 'no more starts'};
    const sent: string[] = [];
    const told = terminalEvent('owner_told', 1, null, item.text, new Date('2026-01-01T00:00:00Z'), {item: item.kind});
    telling({items: [item], events: [told], comment: text => void sent.push(text)});
    expect(sent).toEqual([]);
  });
});
