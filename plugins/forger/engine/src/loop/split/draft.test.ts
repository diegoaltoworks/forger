import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join} from 'path';

import {terminalEvent} from '../events';
import {DRAFT_SECTIONS, draftBody, filedNumber, latestParts, unfiledParts} from './draft';

const declined = (parts: string[] | undefined, at: string, ticket = 'issue-7') =>
  terminalEvent('declined', 1, ticket, 'too-large: x', new Date(at), parts ? {parts} : {});

describe('latestParts', () => {
  const old = declined(['a'], '2000-01-01T00:00:00Z');

  test('the latest decline of the ticket wins, even with no part', () => {
    expect(latestParts([old, declined(['b'], '2000-01-02T00:00:00Z'), declined(['z'], '2000-01-03T00:00:00Z', 'issue-70')], null, 'issue-7')).toEqual(['b']);
    expect(latestParts([old, declined(undefined, '2000-01-02T00:00:00Z')], null, 'issue-7')).toEqual([]);
  });

  test('a record the engine has not read counts when it is newer', () => {
    const record = {ticket: 'issue-7', reason: 'too-large' as const, detail: 'd', parts: ['new'], at: '2000-01-02T00:00:00.000Z'};
    expect(latestParts([old], record, 'issue-7')).toEqual(['new']);
    expect(latestParts([old], {...record, at: '1999-01-01T00:00:00.000Z'}, 'issue-7')).toEqual(['a']);
    expect(latestParts([], record, 'issue-8')).toEqual([]);
  });
});

test('a draft names its origin and holds each section of a ticket with nothing under it', () => {
  const body = draftBody(7, 'The part');
  expect(body.startsWith('Split from #7: The part\n')).toBe(true);
  expect(body.split('\n').slice(1).filter(l => l !== '')).toEqual(DRAFT_SECTIONS.map(s => `## ${s}`));
});

test('the draft sections are the required rows of the ticket sections table', () => {
  const doc = readFileSync(join(import.meta.dir, '../../../../../../docs/03-tickets.md'), 'utf-8');
  const table = doc.split('## Sections')[1]?.split('\n## ')[0];
  const rows = table?.split('\n').filter(l => l.startsWith('| ')).slice(1) ?? [];
  const required = rows.filter(r => !/^\| [^|]+\| optional: a line/.test(r)).map(r => r.split('|')[1]?.trim().split(' / ').at(-1) as string);
  expect(DRAFT_SECTIONS.slice(1)).toEqual(expect.arrayContaining(required.filter(s => s !== 'Problem' && s !== 'Likely cause')));
  expect(DRAFT_SECTIONS).toHaveLength(required.length);
});

test('a part is filed when its marker is there, or its title on a draft of the same ticket', () => {
  const tickets = [
    {title: 'renamed', body: 'Split from #7: a'},
    {title: 'b', body: 'Split from #7, reworded'},
    {title: 'c', body: 'Split from #70: c'},
  ];
  expect(unfiledParts(7, ['a', 'b', 'c'], tickets)).toEqual(['c']);
});

test('the filed number is read from either tracker address', () => {
  expect(filedNumber('https://example.test/o/r/issues/12\n')).toBe(12);
  expect(filedNumber('https://example.test/browse/KEY-34')).toBe(34);
  expect(filedNumber('')).toBeNull();
});
