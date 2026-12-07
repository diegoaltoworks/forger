import {describe, expect, test} from 'bun:test';

import {parsePhasesLine, phasesLine, splitPhases, type Moments} from './split';

const s = (seconds: number) => seconds * 1000;

describe('splitPhases', () => {
  test('the phases of a run add up to no more than its elapsed time', () => {
    // verify starts while the checks run, and merge waits for them after the pass.
    const overlapping: Moments = {start: 0, end: s(600), pushed: s(100), checked: s(400), verifies: [{from: s(150), to: s(250), pass: false}, {from: s(260), to: s(300), pass: true}], merged: s(420)};
    const phases = splitPhases(overlapping);
    expect(phases).toEqual({verify: 140, merge: 120, build: 100, checks: 60});
    expect(Object.values(phases).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(600);
  });

  test('moments outside the run are cut to it', () => {
    expect(splitPhases({start: s(10), end: s(20), pushed: s(30), checked: s(40), verifies: [], merged: null})).toEqual({build: 10, checks: 0});
  });

  test('a merge with no passing verdict has no merge phase', () => {
    expect(splitPhases({start: 0, end: s(9), pushed: null, checked: null, verifies: [], merged: s(5)})).toEqual({build: 9});
  });

  test('the log line reads back, and names only the phases reached', () => {
    expect(phasesLine({build: 5, verify: 0})).toBe('build=5 verify=0');
    expect(parsePhasesLine('build=5 verify=0')).toEqual({build: 5, verify: 0});
  });
});
