import {describe, expect, test} from 'bun:test';

import {workerEnv} from '../loop';
import {fakeContext} from './fake-context.test';
import {hook} from './hook';

function hooked(stdin: string, env: Record<string, string>) {
  const c = fakeContext({deps: {env, stdin: () => stdin}});
  hook.run(c.ctx);
  return c;
}

describe('the hook command', () => {
  test('a call that is not JSON is refused for a worker and left alone for anyone else', () => {
    const worker = hooked('not json', workerEnv('issue-7', 1));
    expect(worker.err).toEqual(['forger hook: the tool call was not JSON, so it cannot be judged; the call is refused']);
    expect(worker.codes).toEqual([2]);
    const person = hooked('not json', {});
    expect([person.err, person.codes]).toEqual([[], []]);
  });

  test('a call with no tool is allowed', () => {
    const c = hooked('{}', workerEnv('issue-7', 1));
    expect([c.err, c.codes]).toEqual([[], []]);
  });
});
