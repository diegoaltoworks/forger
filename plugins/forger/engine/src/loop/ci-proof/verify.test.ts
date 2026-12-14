import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, realpathSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {mergeConfig, type CiProof} from '../../config';
import type {AgentRunner, CommandRunner} from '../../ports';
import {githubTracker} from '../../tracker';
import {handoverComment, handedOver} from '../handover';
import {verifyPr, type VerifyOptions} from '../verify';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const run_ = (name: string, status: string, conclusion: string | null) => ({__typename: 'CheckRun', name, status, conclusion});
const ok = (name: string) => run_(name, 'COMPLETED', 'SUCCESS');

const PROOFS: CiProof[] = [{command: 'bun run check', checks: ['test', 'lint']}];

interface Fixture {
  rollup?: unknown[];
  criterion?: string;
  proofs?: CiProof[];
  /** The head the PR stands at when the checks are read for the proof. */
  headAtRead?: string;
  /** The config file as the base branch holds it; absent when the base does not track one. */
  baseConfig?: string;
}

function fixture(f: Fixture = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-ci-proof-')));
  dirs.push(root);
  const prompts: string[] = [];
  const rollup = f.rollup ?? [ok('test'), ok('lint')];
  const run: CommandRunner = cmd => {
    if (cmd.startsWith('gh pr view') && cmd.includes('headRefName')) {
      return JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'abc', headRefName: 'feat/issue-9', body: '', baseRefName: 'main', statusCheckRollup: rollup});
    }
    if (cmd.startsWith('gh pr view')) return JSON.stringify({headRefOid: f.headAtRead ?? 'abc', statusCheckRollup: rollup});
    if (cmd.startsWith('git ls-tree') && cmd.includes('workloop')) return f.baseConfig === undefined ? '' : '.forger/workloop.config.json\n';
    if (cmd.startsWith('git show') && cmd.includes('workloop')) return f.baseConfig ?? '';
    if (cmd.startsWith('gh issue view')) return `## Acceptance\n- [ ] ${f.criterion ?? '`bun run check` exits 0'}\n- [ ] other thing\n`;
    if (cmd.startsWith('gh pr diff')) return '+diff';
    return '';
  };
  const agent: AgentRunner = {
    async run(o) {
      prompts.push(o.prompt);
      const asked = [...o.prompt.matchAll(/^- (c\d+):/gm)].map(m => m[1]);
      return {exitCode: 0, signal: null, timedOut: false, output: JSON.stringify({verdict: asked.map(criterion => ({criterion, verdict: 'cannot_tell', missing: 'no_test', evidence: []}))})};
    },
  };
  const opts: VerifyOptions = {
    pr: 5,
    queue: 'tracker',
    tracker: githubTracker(run),
    publishStatus: false,
    ticketNaming: 'closing-reference',
    backlogFile: '',
    verdictsDir: join(root, 'v'),
    tmpDir: join(root, 't'),
    tier: {model: 'deep', budget: 1},
    setup: '',
    ciProves: f.proofs ?? PROOFS,
    configPath: '.forger/workloop.config.json',
    model: 'opus',
    verifierCommand: 'forger:verify',
    timeoutMinutes: 1,
    killGraceSeconds: 1,
    sessionId: 's',
    now: () => new Date('2026-01-01T00:00:00Z'),
  };
  return {run, agent, opts, prompts};
}

async function judge(f: Fixture = {}) {
  const x = fixture(f);
  const record = await verifyPr(x.run, x.agent, x.opts);
  return {record, prompt: x.prompts[0], first: record.entries.find(e => e.criterion === 'c1')!};
}

const asked = (prompt: string) => prompt.includes('- c1:');

describe('verify.ci_proves', () => {
  test("a criterion whose command the config says CI proves is met from the head's passing checks", async () => {
    const {first, prompt} = await judge();
    expect(first).toEqual({criterion: 'c1', verdict: 'met', evidence: [{kind: 'ci', ref: 'test: passed'}, {kind: 'ci', ref: 'lint: passed'}]});
    expect(asked(prompt!)).toBe(false);
    expect(prompt).toContain('Already met from the checks');
  });

  test('a criterion whose named check is missing, pending or failed on the head is run as today', async () => {
    const broken = [[ok('test')], [ok('test'), run_('lint', 'IN_PROGRESS', null)], [ok('test'), run_('lint', 'COMPLETED', 'FAILURE')], [ok('test'), run_('lint', 'COMPLETED', 'SKIPPED')], [ok('test'), ok('lint'), {...run_('lint', 'COMPLETED', 'FAILURE'), workflowName: 'other'}]];
    for (const rollup of broken) {
      const {record, prompt} = await judge({rollup});
      expect(asked(prompt!)).toBe(true);
      expect(record.fromChecks).toBeUndefined();
    }
  });

  test('a check that passed on an earlier head proves nothing for the current head', async () => {
    const {record, prompt} = await judge({headAtRead: 'def'});
    expect(asked(prompt!)).toBe(true);
    expect(record.fromChecks).toBeUndefined();
  });

  test('the verdict names the checks a criterion was taken from', async () => {
    const {record} = await judge();
    expect(record.fromChecks).toEqual([{criterion: 'c1', checks: ['test', 'lint']}]);
    const [h] = handedOver([record], 1);
    expect(handoverComment(h!, {})).toContain('- c1: taken from the checks test, lint');
  });

  test('verify.ci_proves is validated: a command and at least one check name for each entry', () => {
    expect(mergeConfig({}).verify.ci_proves).toEqual([]);
    expect(mergeConfig({verify: {ci_proves: PROOFS}}).verify.ci_proves).toEqual(PROOFS);
    const bad: unknown[] = ['x', [null], [{checks: ['a']}], [{command: ' ', checks: ['a']}], [{command: 'x'}], [{command: 'x', checks: []}], [{command: 'x', checks: ['']}], [{command: 'x', checks: 'a'}]];
    for (const ci_proves of bad) expect(() => mergeConfig({verify: {ci_proves: ci_proves as CiProof[]}})).toThrow('verify.ci_proves');
  });

  test('with no verify.ci_proves every command criterion is run as today', async () => {
    const {record, prompt} = await judge({proofs: []});
    expect(asked(prompt!)).toBe(true);
    expect(prompt).not.toContain('Already met from the checks');
    expect(record.fromChecks).toBeUndefined();
  });

  test('only a criterion that says no more than that the listed command succeeds is taken', async () => {
    for (const criterion of ['`bun run check` exits 0 and prints "ok"', '`bun run check --all` exits 0', '`cd web && bun run check` exits 0', '`bun run check` exits 1', 'Test `bun run check` passes']) {
      expect(asked((await judge({criterion})).prompt!)).toBe(true);
    }
    for (const criterion of ['`bun run check` passes.', '`sh -c "bun run check"` exits with code 0']) {
      expect(asked((await judge({criterion})).prompt!)).toBe(false);
    }
  });

  test("the entries come from the base branch's config, so a pull request cannot add its own proof", async () => {
    expect(asked((await judge({baseConfig: '{}'})).prompt!)).toBe(true);
    expect(asked((await judge({baseConfig: 'not json'})).prompt!)).toBe(true);
    expect(asked((await judge({proofs: [], baseConfig: JSON.stringify({verify: {ci_proves: PROOFS}})})).prompt!)).toBe(false);
  });
});
