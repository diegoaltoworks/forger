import {describe, expect, test} from 'bun:test';

import {checksConclusion, parsePr} from './pr-checks';

const status = (context: string, state = 'SUCCESS') => ({__typename: 'StatusContext', context, state});
const posted = [status('ci/build'), status('ci/lint')];

describe('required checks', () => {
  test('a required check that is not posted yet reads as pending', () => {
    expect(checksConclusion(posted, true, ['ci/deploy-gate'])).toBe('pending');
    expect(checksConclusion([], false, ['ci/deploy-gate'])).toBe('pending');
    const pr = parsePr(JSON.stringify({number: 9, state: 'OPEN', statusCheckRollup: posted}), true, ['ci/lint', 'ci/deploy-gate']);
    expect(pr).toMatchObject({checks: 'pending', checks_ok: false, missing_checks: ['ci/deploy-gate']});
  });

  test('a required check posted and passed concludes as success', () => {
    expect(checksConclusion([...posted, status('ci/deploy-gate')], true, ['ci/deploy-gate'])).toBe('success');
  });

  test('a failure wins over a required check that is not posted', () => {
    expect(checksConclusion([status('ci/build', 'FAILURE')], true, ['ci/deploy-gate'])).toBe('failure');
  });

  test('without required checks the conclusion is unchanged', () => {
    expect(checksConclusion(posted, true)).toBe('success');
    expect(checksConclusion(posted, true, [])).toBe('success');
    expect(checksConclusion([], true)).toBe('pending');
    expect(checksConclusion([], false)).toBe('none');
    expect(parsePr(JSON.stringify({number: 9, state: 'OPEN', statusCheckRollup: posted}), true)).not.toHaveProperty('missing_checks');
  });
});
