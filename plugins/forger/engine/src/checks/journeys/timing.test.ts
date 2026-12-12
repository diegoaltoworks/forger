import {describe, expect, test} from 'bun:test';

import {parseJourneysConfig} from './journeys';
import {JourneyTimesError, parseJourneyTimes, renderJourneyTimes, roundSeconds, updateTimes} from './timing';

describe('journey times', () => {
  test('the tolerance defaults to one half and must not be negative', () => {
    const base = {journeys: [{name: 'a', command: 'x', paths: ['src/**']}]};
    expect(parseJourneysConfig(JSON.stringify(base)).time_tolerance).toBe(0.5);
    expect(parseJourneysConfig(JSON.stringify({...base, time_tolerance: 0.2})).time_tolerance).toBe(0.2);
    expect(() => parseJourneysConfig(JSON.stringify({...base, time_tolerance: -1}))).toThrow('"time_tolerance"');
  });

  test('a record round-trips sorted, and a bad one is an error naming the journey', () => {
    expect(renderJourneyTimes({b: 2, a: 1})).toBe('{\n  "a": 1,\n  "b": 2\n}\n');
    expect(parseJourneyTimes('{"a": 1.5}')).toEqual({a: 1.5});
    expect(() => parseJourneyTimes('{"a": "x"}')).toThrow(JourneyTimesError);
    expect(() => parseJourneyTimes('[]')).toThrow('must be an object');
    expect(() => parseJourneyTimes('nope')).toThrow('not valid JSON');
  });

  test('seconds are rounded to a hundredth', () => {
    expect(roundSeconds(1234)).toBe(1.23);
  });

  test('a journey that did not pass is not recorded', () => {
    const out = updateTimes([{name: 'a', seconds: null}], {a: 1}, true);
    expect(out.moved).toEqual([]);
    expect(out.refused[0]).toContain('did not pass');
  });
});
