import {describe, expect, test} from 'bun:test';

import {awaitCleanEngine, changedPaths, engineChangedHalt, engineChangedMessage} from './engine-changed';

test('a renamed file is listed by its new path, and quotes are dropped', () => {
  expect(changedPaths(' M a.ts\n?? "b c.ts"\nR  old.ts -> new.ts\n')).toEqual(['a.ts', 'b c.ts', 'new.ts']);
});

describe('awaitCleanEngine', () => {
  const looks = (answers: string[][]) => () => (answers.length > 1 ? answers.shift() : answers[0]) as string[];

  test('changes that go within the wait are no changes', async () => {
    const slept: number[] = [];
    const sleep = async (ms: number) => void slept.push(ms);
    expect(await awaitCleanEngine(looks([['a.ts'], ['a.ts'], []]), sleep, 60, 5000)).toEqual([]);
    expect(slept).toEqual([5000, 5000]);
  });

  test('changes that outlast the wait are named, and the wait is never exceeded', async () => {
    let waited = 0;
    expect(await awaitCleanEngine(looks([['a.ts']]), async ms => void (waited += ms), 12, 5000)).toEqual(['a.ts']);
    expect(waited).toBe(12_000);
  });
});

describe('engineChangedHalt', () => {
  const event = {event: 'engine_changed', iteration: 3, ticket: 'issue-1', reason: 'verify: a.ts'};

  test('halts on the event of this iteration and ticket, and keeps the ticket', () => {
    expect(engineChangedHalt([event], 3, 'issue-1')).toContain('verify: a.ts was refused');
    expect(engineChangedHalt([event], 3, 'issue-1')).toContain('is not set aside');
  });

  test('another iteration, ticket or event does not halt', () => {
    expect(engineChangedHalt([event], 4, 'issue-1')).toBeNull();
    expect(engineChangedHalt([event], 3, 'issue-2')).toBeNull();
    expect(engineChangedHalt([{...event, event: 'merged'}], 3, 'issue-1')).toBeNull();
  });
});

test('the refusal names the paths and says the ticket is not the cause', () => {
  expect(engineChangedMessage('merge', ['a.ts', 'b.ts'])).toContain('a.ts, b.ts');
  expect(engineChangedMessage('merge', ['a.ts'])).toContain('not the ticket');
});
