import {describe, expect, test} from 'bun:test';

import {mergeConfig} from '../../config';
import {startDecision, startPolicy, type StartIssue} from './start';

const policy = startPolicy(mergeConfig({owners: ['helper'], tracker: {ignore: ['wayfinder:*']}}), 'the-owner');

const OPENED: StartIssue = {author: 'stranger', bot: false, open: true, labels: [], changes: [], approvals: []};
const at = (author: string | null, time: string) => ({author, at: `2026-01-01T${time}Z`});
const decide = (issue: Partial<StartIssue>, over = policy) => startDecision({...OPENED, ...issue}, over).action;

describe('startDecision', () => {
  test('an issue from a stranger never starts a worker', () => {
    expect(decide({})).toBe('reply');
    expect(decide({author: null})).toBe('reply');
    expect(decide({changes: [at('the-owner', '10:00:00')]})).toBe('reply');
  });

  test('an issue from the owner starts', () => {
    expect(decide({author: 'The-Owner'})).toBe('start');
    expect(decide({author: 'helper', changes: [at('the-owner', '10:00:00')]})).toBe('start');
  });

  test('an approval by a trusted account starts a stranger\'s issue', () => {
    expect(decide({changes: [at('stranger', '09:00:00')], approvals: [at('helper', '10:00:00')]})).toBe('start');
  });

  test('an issue edited after its approval needs a new approval', () => {
    const approvals = [at('the-owner', '10:00:00')];
    expect(startDecision({...OPENED, approvals, changes: [at('stranger', '11:00:00')]}, policy)).toEqual({
      action: 'reply',
      reason: 'the title or the body changed after the approval: it needs a new one',
    });
    expect(decide({approvals, changes: [at('stranger', '10:00:00')]})).toBe('reply');
    expect(decide({approvals: [...approvals, at('the-owner', '12:00:00')], changes: [at('stranger', '11:00:00')]})).toBe('start');
  });

  test('a time that cannot be read holds no approval', () => {
    expect(decide({approvals: [{author: 'the-owner', at: ''}]})).toBe('reply');
    expect(decide({approvals: [at('the-owner', '10:00:00')], changes: [{author: 'stranger', at: ''}]})).toBe('reply');
  });

  test('an approval from an account that is not trusted counts for nothing', () => {
    expect(decide({approvals: [at('stranger', '10:00:00'), at('passer-by', '10:01:00'), at(null, '10:02:00')]})).toBe('reply');
  });

  test('an owner\'s issue that another account changed needs an approval', () => {
    const changes = [at('passer-by', '10:00:00')];
    expect(decide({author: 'the-owner', changes})).toBe('reply');
    expect(decide({author: 'the-owner', changes: [at(null, '10:00:00')]})).toBe('reply');
    expect(decide({author: 'the-owner', changes, approvals: [at('the-owner', '11:00:00')]})).toBe('start');
  });

  test('a project can require an approval for the owner\'s own issue', () => {
    const strict = startPolicy(mergeConfig({intake: {start_without_approval: false}}), 'the-owner');
    expect(decide({author: 'the-owner'}, strict)).toBe('reply');
    expect(decide({author: 'the-owner', approvals: [at('the-owner', '10:00:00')]}, strict)).toBe('start');
  });

  test('a bot, a closed issue and an ignored label are ignored, approved or not', () => {
    const approved: Partial<StartIssue> = {author: 'the-owner', approvals: [at('the-owner', '10:00:00')]};
    expect(decide({...approved, bot: true})).toBe('ignore');
    expect(decide({...approved, author: 'dependabot[bot]'})).toBe('ignore');
    expect(decide({...approved, author: 'app/renovate'})).toBe('ignore');
    expect(decide({...approved, open: false})).toBe('ignore');
    expect(decide({...approved, labels: ['wayfinder:map']})).toBe('ignore');
  });

  test('the setting that turns off the start without approval must be true or false', () => {
    expect(() => mergeConfig({intake: {start_without_approval: 'no' as unknown as boolean}})).toThrow('intake.start_without_approval');
  });
});
