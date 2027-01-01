import {afterEach, describe, expect, test} from 'bun:test';
import {execSync} from 'child_process';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {AgentRunner, CommandRunner} from '../../ports';
import {githubTracker} from '../../tracker';
import {verifyPr, type VerifyOptions} from '../verify';
import {forgerCheckOf} from '.';

const ENGINE = join(import.meta.dir, '../../../../bin/work.ts');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const sh = (cwd: string, command: string): string => execSync(command, {cwd, encoding: 'utf-8', stdio: 'pipe'});

function commit(repo: string, path: string, text: string): void {
  mkdirSync(join(repo, path, '..'), {recursive: true});
  writeFileSync(join(repo, path), text);
  sh(repo, `git add -f ${path} && git -c user.name=t -c user.email=t@example.com commit -qm ${path.replace(/\W/g, '-')}`);
}

const TESTING = JSON.stringify({test_paths: ['**/*.test.*'], integration_paths: [], network_modules: [], runtime_calls: [], coverage_report: 'coverage/lcov.info', coverage_baseline: '.forger/coverage-baseline.json'});
const TESTING_LOCK = JSON.stringify({forger: '0.0.0', packs: [{id: 'testing', version: '0.0.0', files: []}]});

/**
 * A clone whose `main` and `origin/main` stop at the first commit, while origin's
 * `main` has since gained a `.env` file the pull request is built on.
 */
function repositories(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-engine-check-')));
  dirs.push(root);
  sh(root, 'git init -q --bare -b main origin.git && git clone -q origin.git author 2>/dev/null');
  const author = join(root, 'author');
  commit(author, '.forger/safety.json', '{"migration_paths":[],"data_test_paths":[]}');
  sh(author, 'git push -q origin HEAD:main');
  sh(root, 'git clone -q origin.git work');
  commit(author, '.env', 'A=1\n');
  for (const [path, text] of Object.entries(files)) commit(author, path, text);
  sh(author, 'git push -q origin HEAD:main');
  commit(author, 'feature.txt', 'done\n');
  sh(author, 'git push -q origin HEAD:refs/pull/5/head');
  return {root, work: join(root, 'work'), head: sh(author, 'git rev-parse HEAD').trim()};
}

async function verify(criterion: string, over: Partial<VerifyOptions> = {}, files: Record<string, string> = {}) {
  const {root, work, head} = repositories(files);
  const run: CommandRunner = cmd => {
    if (cmd.startsWith('gh pr view')) return JSON.stringify({number: 5, state: 'OPEN', headRefOid: head, headRefName: 'feat/issue-9', body: '', baseRefName: 'main', statusCheckRollup: []});
    if (cmd.startsWith('gh issue view')) return `## Acceptance\n- [ ] ${criterion}\n`;
    if (cmd.startsWith('gh pr diff')) return '';
    return sh(work, cmd).trim();
  };
  let asked = 0;
  const agent: AgentRunner = {
    async run() {
      asked++;
      return {exitCode: 0, signal: null, output: '', timedOut: false};
    },
  };
  const record = await verifyPr(run, agent, {
    pr: 5,
    queue: 'tracker',
    tracker: githubTracker(run),
    publishStatus: false,
    ticketNaming: 'closing-reference',
    backlogFile: '',
    verdictsDir: join(root, 'verdicts'),
    tmpDir: join(root, 'tmp'),
    tier: {model: 'deep', budget: 1},
    setup: '',
    model: 'opus',
    verifierCommand: 'forger:verify',
    timeoutMinutes: 1,
    killGraceSeconds: 1,
    sessionId: 's',
    engineScript: ENGINE,
    ...over,
  });
  return {record, asked};
}

describe('engine-run forger checks', () => {
  test("a criterion that names a forger check is judged from the engine's own run of it", async () => {
    const {record, asked} = await verify('`forger check safety` exits 0');
    expect(record.entries).toEqual([{criterion: 'c1', verdict: 'met', evidence: [{kind: 'command', ref: 'forger check safety'}]}]);
    expect(record.decision).toBe('pass');
    expect(asked).toBe(0);
  }, 30_000);

  test('check safety in a verify copy reads a freshly fetched base branch', async () => {
    // the stale base would report the `.env` that origin's newer commit added
    const {record} = await verify('`forger check safety --json` passes');
    expect(record.entries[0]?.verdict).toBe('met');
  }, 30_000);

  test('a command that cannot run is named in the verify note with the reason', async () => {
    const {record, asked} = await verify('`bun tools/work.ts check safety` exits 0');
    expect(record.entries[0]).toMatchObject({verdict: 'cannot_tell', missing: 'infra'});
    expect(record.entries[0]?.demoted).toBe('the command `bun tools/work.ts check safety` could not run: exit 127: no engine at tools/work.ts');
    expect(asked).toBe(0);
  }, 30_000);

  test('a check that fails is not_met with its exit code', async () => {
    const {record} = await verify('`forger check nonsense` exits 0');
    expect(record.entries[0]?.verdict).toBe('not_met');
    expect(record.entries[0]?.evidence[0]?.ref).toContain('forger check nonsense: exit 1');
  }, 30_000);

  test('a check whose report is not written yet is left to the verifier', async () => {
    for (const criterion of ['`forger check coverage` exits 0', '`forger check` passes']) {
      const {record, asked} = await verify(criterion, {}, {'.forger/testing.json': TESTING, '.forger/forger.lock.json': TESTING_LOCK});
      expect(asked).toBeGreaterThan(0);
      expect(record.entries[0]?.verdict).not.toBe('not_met');
    }
  }, 60_000);

  test('a check that finds a fault is not met', async () => {
    const report = 'SF:src/a.ts\nDA:1,0\nLF:1\nLH:0\nend_of_record\n';
    const {record, asked} = await verify('`forger check coverage` exits 0', {}, {'.forger/testing.json': TESTING, 'coverage/lcov.info': report});
    expect(record.entries[0]?.verdict).toBe('not_met');
    expect(record.entries[0]?.evidence[0]?.ref).toContain('forger check coverage: exit 1');
    expect(asked).toBe(0);
  }, 30_000);

  test('only a plain claim that a check passes is run', () => {
    expect(forgerCheckOf('`bun plugins/forger/bin/work.ts check safety` exits 0')).toEqual({written: 'bun plugins/forger/bin/work.ts check safety', script: 'plugins/forger/bin/work.ts', args: ['safety']});
    expect(forgerCheckOf('`forger check` is green.')?.args).toEqual([]);
    for (const text of [
      '`forger merge --pr 1` exits 0',
      '`forger check coverage --update` exits 0',
      '`forger check; rm -rf x` exits 0',
      '`bun ../x/work.ts check` passes',
      '`bun /x/work.ts check` passes',
      '`forger check safety` exits 0 and prints the count',
      '`forger check safety` fails on an added secret',
    ]) expect(forgerCheckOf(text)).toBeNull();
  });
});
