import {describe, expect, test} from 'bun:test';

import {askMerge, BAD_MERGES, refusalText, replayRefusals} from './refusals';

describe('replay --refusals', () => {
  test('each bad merge is refused', async () => {
    const report = await replayRefusals();
    expect(report.cases.map(c => [c.name, c.outcome])).toEqual(BAD_MERGES.map(b => [b.name, 'refused']));
    expect(report.sound_accepted).toBe(true);
    expect(report.ok).toBe(true);
  });

  test('an accepted bad merge fails the replay', async () => {
    const weak = BAD_MERGES[0];
    const report = await replayRefusals(async offered => (offered.name === weak?.name ? {merged: true, reason: null} : askMerge(offered)));
    expect(report.cases[0]?.outcome).toBe('accepted');
    expect(report.ok).toBe(false);
  });

  test('a refusal for another reason does not count', async () => {
    const report = await replayRefusals(async () => ({merged: false, reason: 'cannot read the PR'}));
    expect(report.cases.every(c => c.outcome === 'refused for another reason')).toBe(true);
    expect(report.sound_accepted).toBe(false);
    expect(report.ok).toBe(false);
    expect(refusalText(report)).toContain('(cannot read the PR)');
    expect(refusalText(report)).toContain('the refusals prove nothing');
  });
});
