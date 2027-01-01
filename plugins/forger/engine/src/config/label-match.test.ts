import {describe, expect, test} from 'bun:test';

import {labelMatches} from './label-match';

describe('labelMatches', () => {
  test('a trailing star matches a prefix; otherwise the match is exact', () => {
    expect(labelMatches('wayfinder:map', 'wayfinder:*')).toBe(true);
    expect(labelMatches('wayfinder', 'wayfinder:*')).toBe(false);
    expect(labelMatches('question', 'question')).toBe(true);
    expect(labelMatches('questions', 'question')).toBe(false);
  });
});
