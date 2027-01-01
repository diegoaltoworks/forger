import {describe, expect, test} from 'bun:test';

import {completedIn, followBase} from './follow';

const fails = (): never => {
  throw new Error('offline\nmore');
};

describe('followBase', () => {
  test('a fetch that fails warns and judges by the last fetch', () => {
    const warnings: string[] = [];
    const followed = followBase(cmd => (cmd.startsWith('git fetch') ? fails() : '0'), 'main', null, m => warnings.push(m));
    expect(followed).toEqual({kind: 'current'});
    expect(warnings).toEqual(['main could not be fetched, so a merge made since the last fetch is not seen: offline']);
  });

  test('a checkout on another branch is not moved', () => {
    const calls: string[] = [];
    const followed = followBase(
      cmd => {
        calls.push(cmd);
        return cmd.startsWith('git rev-list') ? '2' : cmd.startsWith('git branch') ? 'topic' : '';
      },
      'main',
      null,
      () => {}
    );
    expect(followed).toEqual({kind: 'stuck', reason: 'it is on "topic", not main', landed: []});
    expect(calls.some(c => c.startsWith('git merge'))).toBe(false);
  });

  test('a git that cannot answer leaves the checkout stuck, with nothing landed', () => {
    const followed = followBase(cmd => (cmd.startsWith('git fetch') ? '' : fails()), 'main', '.forger/backlog.json', () => {});
    expect(followed).toEqual({kind: 'stuck', reason: 'offline', landed: []});
  });
});

describe('completedIn', () => {
  test('names the completed tickets, and none for text that is no backlog', () => {
    expect(completedIn('{"features":{"a":{"status":"completed"},"b":{"status":"not_started"},"c":null}}')).toEqual(['a']);
    expect(completedIn('{}')).toEqual([]);
    expect(completedIn('')).toEqual([]);
  });
});
