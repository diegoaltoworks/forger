import {describe, expect, test} from 'bun:test';

import {
  holdingPrs,
  mergedOpenAnomaly,
  mergedPrNaming,
  mergedPrsCommand,
  outsidePrAnomaly,
  outsidePrs,
  parseMergedPrs,
  parseOpenPrs,
  referencesIssue,
} from './outside-prs';

const open = (number: number, author: string, title = '', closes: number[] = []) => ({number, title, author, closes});

describe('parseOpenPrs', () => {
  test('reads the fields the loop needs, with defaults for the missing ones', () => {
    const raw = JSON.stringify([{number: 3, title: 't', author: {login: 'a'}, closingIssuesReferences: [{number: 9}]}, {number: 4}]);
    expect(parseOpenPrs(raw)).toEqual([open(3, 'a', 't', [9]), open(4, '')]);
  });
  test('rejects what is not a list of pull requests', () => {
    expect(() => parseOpenPrs('{}')).toThrow('expected an array');
    expect(() => parseOpenPrs('[{"title":"x"}]')).toThrow('has no number');
  });
});

describe('which open PRs hold an issue', () => {
  test('outside PRs are those of other accounts', () => {
    expect(outsidePrs([open(1, 'loop'), open(2, 'someone')], ['loop']).map(p => p.number)).toEqual([2]);
  });
  test('a PR holds an issue by a closing reference or by its number in the title', () => {
    expect(referencesIssue(open(1, 'x', '', [7]), 7)).toBe(true);
    expect(referencesIssue(open(1, 'x', 'fix #7 now'), 7)).toBe(true);
    expect(referencesIssue(open(1, 'x', 'fix #70'), 7)).toBe(false);
    expect(referencesIssue(open(1, 'x', 'org/repo#7'), 7)).toBe(false);
    expect(holdingPrs([open(1, 'x', 'fix #7'), open(2, 'x', 'other')], 7).map(p => p.number)).toEqual([1]);
  });
  test('the anomaly says how to triage, and how to list an account of the loop when the PR holds a ticket', () => {
    expect(outsidePrAnomaly(open(5, 'bob'))).not.toContain('loop_logins');
    expect(outsidePrAnomaly(open(5, 'bob'), true)).toContain('list it in tracker.loop_logins');
  });
});

describe('merged PRs of the loop', () => {
  const merged = (number: number, author: string, branch: string, body: string, mergedAt: string) => ({number, author, branch, body, mergedAt});

  test('the command quotes the base branch', () => {
    expect(mergedPrsCommand("it's")).toContain(`--base 'it'\\''s'`);
  });
  test('reads the fields, with defaults for the missing ones', () => {
    const raw = JSON.stringify([{number: 1, author: {login: 'a'}, headRefName: 'feat/issue-2', body: 'b', mergedAt: 'T'}, {number: 2}]);
    expect(parseMergedPrs(raw)).toEqual([merged(1, 'a', 'feat/issue-2', 'b', 'T'), merged(2, '', '', '', '')]);
    expect(() => parseMergedPrs('{}')).toThrow('expected an array');
    expect(() => parseMergedPrs('[{}]')).toThrow('has no number');
  });
  test('the latest PR of the loop naming the issue by branch or closing line is found', () => {
    const prs = [
      merged(1, 'loop', 'feat/issue-5', '', '2026-01-01'),
      merged(2, 'loop', 'other', 'Closes #5', '2026-02-01'),
      merged(3, 'someone', 'feat/issue-5', '', '2026-03-01'),
      merged(4, 'loop', 'other', 'mentions #5', '2026-04-01'),
    ];
    expect(mergedPrNaming(prs, ['loop'], 5)?.number).toBe(2);
    expect(mergedPrNaming(prs, ['loop'], 6)).toBeNull();
    expect(mergedOpenAnomaly(5, 2)).toContain('#5 is open but PR #2');
  });
});
