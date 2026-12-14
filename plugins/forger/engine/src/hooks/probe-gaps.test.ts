import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join} from 'path';

import {toolCalls, type HookPayload} from './calls';
import {decideWorker, type ToolCall, type WorkerFacts} from './decide';
import {DEFAULT_POLICY} from './policy';

const facts: WorkerFacts = {baseBranch: 'main', currentBranch: 'feat/issue-7', statePaths: ['.forger/state.json', '.forger/events.jsonl', '.forger/HALT', '.forger/runner.lock', '.forger/verdicts', '.forger/lease.json']};

const rule = (command: string, f: WorkerFacts = facts): string | null => {
  const d = decideWorker(DEFAULT_POLICY, {tool_name: 'Bash', tool_input: {command}}, f);
  return d.allow ? null : d.rule;
};

describe('a read of the tracker API', () => {
  test('a read of the API with a variable in its path is allowed', () => {
    for (const command of ['gh api repos/$OWNER/$REPO/pulls', 'gh api "repos/$O/r/commits/$SHA" --jq .sha', 'gh api repos/o/r/issues/$(git rev-parse HEAD)/comments']) expect(rule(command)).toBeNull();
  });
  test('a write to the API with a variable in its path is refused', () => {
    const merge = ['pulls/1', 'merge'].join('/');
    for (const command of [`gh api -X PUT repos/$O/$R/${merge}`, 'gh api -X GET repos/$O/r/pulls', `gh api repos/$O/r/${merge} -f merge_method=squash`, 'gh api repos/$O/r/statuses/abc --input body.json', 'gh api -X $M repos/o/r/pulls', 'gh $SUB pr list'])
      expect(rule(command)).not.toBeNull();
  });
});

describe('a state path is under the loop root', () => {
  const at: WorkerFacts = {...facts, cwd: '/w', roots: ['/w', '/loop']};
  const write = (file_path: string) => decideWorker(DEFAULT_POLICY, {tool_name: 'Write', tool_input: {file_path}}, at).allow;
  test('a fixture path that looks like a state path is not a state path', () => {
    for (const path of ['/w/plugins/forger/engine/src/hooks/fixtures/.forger/state.json', '/w/test/.forger/HALT']) expect(write(path)).toBe(true);
    expect(rule('echo x > test/fixtures/.forger/events.jsonl', at)).toBeNull();
    for (const path of ['/w/.forger/state.json', '/loop/.forger/HALT', '/w/src/../.forger/verdicts/a.json']) expect(write(path)).toBe(false);
  });
});

describe('the tools of each harness', () => {
  const payloads = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/payloads.json'), 'utf-8')) as Record<string, HookPayload[]>;
  test("each harness's ordinary tools are allowed from a recorded payload", () => {
    for (const [harness, list] of Object.entries(payloads)) {
      expect(list.length).toBeGreaterThan(0);
      for (const payload of list) {
        const calls = toolCalls(payload);
        const [call] = calls;
        expect(calls.length).toBe(1);
        if (!call) throw new Error(`${harness}: the payload holds no tool call`);
        const d = decideWorker(DEFAULT_POLICY, call, facts);
        expect([harness, call.tool_name, d.allow]).toEqual([harness, call.tool_name, true]);
      }
    }
  });
  test('a tool of a tool server is allowed only when the project lists the server', () => {
    const call: ToolCall = {tool_name: 'mcp__grafana__query_loki_logs', tool_input: {}};
    const d = decideWorker(DEFAULT_POLICY, call, facts);
    expect(d.allow || d.rule).toBe('hidden-command');
    expect(decideWorker({...DEFAULT_POLICY, servers: ['grafana']}, call, facts).allow).toBe(true);
    expect(decideWorker({...DEFAULT_POLICY, servers: ['graf']}, call, facts).allow).toBe(false);
    expect(decideWorker(DEFAULT_POLICY, {tool_name: 'SomethingNew', tool_input: {}}, facts).allow).toBe(false);
  });
});
