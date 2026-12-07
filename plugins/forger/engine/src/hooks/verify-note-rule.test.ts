import {describe, expect, test} from 'bun:test';

import {decideWorker} from './decide';
import {DEFAULT_POLICY} from './policy';

const facts = {baseBranch: 'main', currentBranch: 'feat/x', statePaths: ['.forger/verdicts']};
const call = (command: string) => ({tool_name: 'Bash', tool_input: {command}});
const ruleOf = (command: string, verifier = false) => {
  const d = decideWorker({...DEFAULT_POLICY, rules: []}, call(command), {...facts, verifier});
  return d.allow ? null : d.rule;
};

describe('who may report a judgement', () => {
  test("a worker's verify-note call is refused, under any policy", () => {
    for (const command of ['bun plugins/forger/bin/work.ts verify-note --criterion c1 --result met', 'FORGER_VERIFY_RUN=x work verify-note', 'bun "$W/bin/work.ts" verify-note', 'bash -c "bun /p/bin/work.ts verify-note"']) {
      expect(ruleOf(command)).toBe('verify-note');
    }
  });

  test('the verifier of the run is allowed, and so is naming the command', () => {
    expect(ruleOf('bun /p/bin/work.ts verify-note --criterion c1 --result met', true)).toBeNull();
    expect(ruleOf('grep -rn verify-note plugins')).toBeNull();
  });
});
