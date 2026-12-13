import {describe, expect, test} from 'bun:test';

import {REDACTED_VARIABLES} from './docker-plan';

describe('the names whose values are redacted', () => {
  test('the tracker and app credentials are among the redacted names', () => {
    expect(REDACTED_VARIABLES).toContain('JIRA_API_TOKEN');
    expect(REDACTED_VARIABLES).toContain('FORGER_APP_PRIVATE_KEY');
    expect(REDACTED_VARIABLES).toContain('GH_TOKEN');
  });
});
