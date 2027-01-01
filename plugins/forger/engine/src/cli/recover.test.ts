import {afterEach, describe, expect, test} from 'bun:test';
import {generateKeyPairSync} from 'crypto';

import {mergeConfig} from '../config';
import {beforeWorker, eventLine, terminalEvent, type VerdictRecord} from '../loop';
import type {CommandRunner} from '../ports';
import {openPrPorts, recover} from './recover';
import {fakeGh, project, recordVerdict, removeProjects, verifierSaying, verifyContext} from './verify-fake.test';

afterEach(removeProjects);

const fail = (): never => {
  throw new Error('offline');
};

const failed = {__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/1/job/2'};
const view = (rollup: unknown[]) => JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'abc', headRefName: 'feat/issue-9', baseRefName: 'main', statusCheckRollup: rollup});

describe('the ports to an open pull request', () => {
  const found = (run: CommandRunner) => openPrPorts(verifyContext({run}).ctx).find('issue-9');

  test('finds the pull request with the log of each failing check', () => {
    const run: CommandRunner = cmd => {
      if (cmd.startsWith('gh pr list')) return JSON.stringify([{number: 5, author: {login: 'bot'}}]);
      if (cmd.startsWith('gh pr view')) return view([failed]);
      if (cmd.startsWith('gh run view')) return 'gates\tstep\t2000-01-01T00:00:00Z it broke\n';
      return '';
    };
    expect(found(run)).toMatchObject({number: 5, author: 'bot', checks: 'failure', failing_checks: ['gates'], failing_logs: [{name: 'gates'}]});
  });

  test('finds none when there is none or gh cannot say', () => {
    expect(found(() => '[]')).toBeNull();
    expect(found(fail)).toBeNull();
    expect(openPrPorts(verifyContext({run: fail}).ctx).loopAccounts()).toEqual([]);
  });

  test('names the account of the loop, updates the branch and reads its new checks', async () => {
    const calls: string[] = [];
    const run = fakeGh(undefined, cmd => {
      calls.push(cmd);
      return cmd.startsWith('gh api user') ? 'bot\n' : undefined;
    });
    const ports = openPrPorts(verifyContext({run, deps: {sleep: async () => {}}}).ctx);
    expect(ports.loopAccounts()).toContain('bot');
    ports.update(5);
    expect(calls.length).toBeGreaterThan(1);
    expect(await ports.newHeadChecks(5, 'other')).not.toBeNull();
  });

  test("names the account of the project's GitHub App, also when its token has no user to read", () => {
    const noUser = openPrPorts(verifyContext({run: fakeGh(undefined, cmd => (cmd.startsWith('gh api user') ? '' : undefined)), parts: {appLogin: () => 'app/my-loop'}}).ctx);
    expect(noUser.loopAccounts()).toEqual(['app/my-loop']);
  });

  test('verifies and merges with the same rules as the commands', async () => {
    const ports = openPrPorts(verifyContext({deps: {agent: verifierSaying('not_met')}}).ctx);
    expect(await ports.verify(5)).toEqual({decision: 'block', open: ['c1 not_met'], pending: false});
    const root = project();
    recordVerdict(root, {decision: 'block'});
    const merged = await openPrPorts(verifyContext({root}).ctx).merge(5);
    expect(merged.merged).toBe(false);
    expect(merged.reason).not.toBeNull();
  });

  test('a merge into a base that is not the default branch says when the ticket cannot be closed', async () => {
    const root = project();
    recordVerdict(root);
    const run = fakeGh(undefined, cmd => {
      if (cmd.startsWith('gh repo view')) return 'trunk\n';
      if (cmd.includes('--json baseRefName,headRefName,url')) return JSON.stringify({baseRefName: 'main', headRefName: 'feat/issue-9'});
      return cmd.startsWith('gh pr view 5 --json number') ? JSON.stringify({number: 5, state: 'MERGED', headRefOid: 'abc1234', statusCheckRollup: []}) : undefined;
    });
    const c = verifyContext({root, run});
    expect(await openPrPorts(c.ctx).merge(5)).toEqual({merged: true, reason: null, held: false, pending: false});
    expect(c.err.join('\n')).toStartWith('PR #5 merged but its ticket was not closed: ');
  });
});

describe('recover', () => {
  async function recovered(event: 'unverified' | 'halted' | null, reason: string, setup: {json?: boolean; verdict?: string; setAsides?: {ticket: string}[]} = {}) {
    const resumed: string[] = [];
    const runner = {
      statusReport: () => ({halted: event !== null}),
      recoverHalt: (detail: string) => void resumed.push(detail),
      haltTexts: () => [reason],
      setAsides: () => setup.setAsides ?? [],
    };
    const calls: string[] = [];
    const run = fakeGh(undefined, cmd => {
      calls.push(cmd);
      return cmd.startsWith('gh issue create') ? 'https://example.invalid/issues/1\n' : undefined;
    });
    const line = event === null ? '' : eventLine(terminalEvent(event, 0, null, reason));
    const c = verifyContext({
      run,
      values: {json: setup.json},
      deps: {agent: verifierSaying(setup.verdict ?? 'met')},
      parts: {runner, stateStore: {readEvents: () => line, readState: () => null, appendEvent: () => {}}},
    });
    await recover.run(c.ctx);
    return {...c, resumed, calls};
  }

  test('says so when no halt is standing', async () => {
    const r = await recovered(null, '', {json: true});
    expect(JSON.parse(r.out[0] ?? '')).toMatchObject({recovered: false, kind: 'none'});
    expect(r.codes).toEqual([]);
  });

  test('a merged head that passes resumes the loop', async () => {
    const r = await recovered('unverified', 'PR #5 merged unverified');
    expect(r.resumed).toEqual(['PR #5 verified after the merge: pass']);
    expect(r.codes).toEqual([]);
  });

  test('a merged head that blocks keeps the HALT, files the revert and exits 1', async () => {
    const r = await recovered('unverified', 'PR #5 merged unverified', {verdict: 'not_met'});
    expect(r.resumed).toEqual([]);
    expect(r.calls.some(c => c.startsWith('gh issue create'))).toBe(true);
    expect(r.codes).toEqual([1]);
  });

  test('a set-aside halt and a nothing-merged halt read the tracker', async () => {
    const aside = await recovered('halted', 'Set aside 2 tickets in a row for shared causes, with no merge between them.\n- issue-1 (shared): the checks failed', {setAsides: [{ticket: 'issue-1'}]});
    expect(aside.out[0]).toContain('issue-1');
    expect(aside.resumed).toEqual([]);
    const nothing = await recovered('halted', '"issue-9" reads completed in the backlog but nothing merged');
    expect(nothing.out[0]).toContain('issue-9');
    expect(nothing.codes).toEqual([1]);
  });
});

describe('a verdict the engine already recorded', () => {
  /** The ports over one recorded pass for pull request 5; a status post exits with `posted`. */
  function scene(change: Partial<VerdictRecord> = {}, posted = 0, config: Record<string, unknown> = {}, deps: Record<string, unknown> = {}, run = fakeGh()) {
    const root = project(config);
    recordVerdict(root, change);
    const calls: string[] = [];
    const capture = () => (cmd: string) => (calls.push(cmd), {stdout: '', stderr: 'HTTP 502', exitCode: posted});
    return {ports: openPrPorts(verifyContext({root, run, deps, parts: {capture}}).ctx), calls};
  }

  test('a recorded pass is used again and its status is posted again', async () => {
    const {ports, calls} = scene();
    expect(await ports.recorded?.(5, 'abc1234')).toEqual({decision: 'pass', open: [], pending: false});
    expect(calls.filter(c => c.includes('/statuses/abc1234'))).toHaveLength(1);
  });

  test('a status that still cannot be posted is said, as no fault of the pull request', async () => {
    const {ports} = scene({}, 1);
    expect((await ports.recorded?.(5, 'abc1234'))?.unavailable).toContain('the verify status was not set');
  });

  test('with a GitHub App the status is posted as the app, and a repository with no remote is said', async () => {
    const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}, publicKeyEncoding: {type: 'spki', format: 'pem'}});
    const {app_id_variable: id, app_key_variable: key} = mergeConfig({}).credentials.github;
    const posts: string[] = [];
    const githubApi = {
      request: async (_method: string, path: string, bearer: string) => {
        posts.push(`${path} ${path.includes('/statuses/') ? bearer : ''}`.trim());
        return path.endsWith('/installation') ? {status: 200, body: {id: 1}} : {status: 201, body: {token: 'app-token'}};
      },
    };
    const config = {credentials: {github: {source: 'app'}}};
    const deps = {githubApi, env: {[id]: '42', [key]: privateKey}};
    const remote = (origin: () => string) => fakeGh(undefined, cmd => (cmd === 'git remote get-url origin' ? origin() : undefined));
    const app = scene({}, 0, config, deps, remote(() => 'https://github.com/o/r.git\n'));
    expect((await app.ports.recorded?.(5, 'abc1234'))?.unavailable).toBeUndefined();
    expect(posts.at(-1)).toBe('/repos/o/r/statuses/abc1234 app-token');
    expect(app.calls).toEqual([]);
    const none = scene({}, 0, config, deps, remote(fail));
    expect((await none.ports.recorded?.(5, 'abc1234'))?.unavailable).toContain('offline');
  });

  test('a verdict left open by what can still change is judged again, and a settled one is not', async () => {
    const entry = (missing: 'pending' | 'infra' | 'no_test') => ({decision: 'unclear' as const, entries: [{criterion: 'c1', verdict: 'cannot_tell' as const, missing, evidence: []}]});
    expect(await scene(entry('pending')).ports.recorded?.(5, 'abc1234')).toBeNull();
    expect(await scene(entry('infra')).ports.recorded?.(5, 'abc1234')).toBeNull();
    expect(await scene(entry('no_test')).ports.recorded?.(5, 'abc1234')).toEqual({decision: 'unclear', open: ['c1 cannot_tell'], pending: false});
  });

  test("uncommitted changes in the engine's own source are told to the loop", async () => {
    const run = fakeGh(undefined, cmd => (cmd.includes('status --porcelain') ? ' M src/a.ts\n' : undefined));
    const root = project({limits: {engineChangedWaitSeconds: 0}});
    expect(await openPrPorts(verifyContext({root, run}).ctx).engineChanges?.()).toEqual(['src/a.ts']);
  });

  test('a pass judged against another branch is no verdict', async () => {
    const {ports, calls} = scene({base: 'weak'});
    expect(await ports.recorded?.(5, 'abc1234')).toBeNull();
    expect(calls).toEqual([]);
  });

  test("a pull request that cannot be read is the engine's trouble, not a refusal", async () => {
    const ports = openPrPorts(verifyContext({run: fail}).ctx);
    expect((await ports.verify(5)).unavailable).toContain('cannot read PR #5');
  });

  test("a head that cannot be fetched is the engine's trouble too", async () => {
    const run = fakeGh(undefined, cmd => (cmd.startsWith('git fetch origin pull/') ? fail() : undefined));
    expect((await openPrPorts(verifyContext({run}).ctx).verify(5)).unavailable).toContain('cannot fetch PR #5: offline');
  });

  test('a log that cannot be read is an infrastructure error and starts no worker', async () => {
    const asked: {prompt: string; returns?: {path: string}[]}[] = [];
    const agent = {
      async run(o: (typeof asked)[number]) {
        asked.push(o);
        return {...(await verifierSaying('met').run({cwd: '/nowhere/x', ...o} as never)), returned: {'/box/.git/forger-commands.jsonl': {error: 'no such file'}}};
      },
    };
    const sandbox = {id: 'docker', pluginRoot: '/opt/engine', inside: {root: '/box', files: '/box/.git'}};
    const run = fakeGh(undefined, cmd => (cmd.startsWith('gh pr list') ? JSON.stringify([{number: 5, author: {login: 'bot'}}]) : cmd.startsWith('gh api user') ? 'bot\n' : undefined));
    const ports = {...openPrPorts(verifyContext({run, deps: {agent, sandbox}}).ctx), engineChanges: undefined};
    const before = await beforeWorker('issue-9', false, ports as never);
    expect(before).toMatchObject({merged: false, note: null, finish: {kind: 'waiting', pr: 5}});
    expect(JSON.stringify(before)).toContain('infrastructure error: the verifier\'s command log could not be read from its sandbox: no such file');
    expect(asked[0]?.prompt).toContain("bun /opt/engine/bin/work.ts run-logged --file '/box/.git/forger-commands.jsonl' --root '/box'");
    expect(asked[0]?.returns?.map(r => r.path)).toEqual(['/box/.git/forger-commands.jsonl', '/box/.git/forger-judgements.jsonl']);
  });

  test('a pull request aimed at another branch is refused, not waited on', async () => {
    const run = fakeGh(undefined, cmd => (cmd.startsWith('gh pr view') ? JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'abc1234', headRefName: 'feat/issue-9', body: '', baseRefName: 'weak', statusCheckRollup: []}) : undefined));
    await expect(openPrPorts(verifyContext({run}).ctx).verify(5)).rejects.toThrow('targets weak');
  });
});
