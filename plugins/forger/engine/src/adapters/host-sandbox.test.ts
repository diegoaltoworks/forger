import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandResult, Sandbox, SandboxStart} from '../ports';
import {claudeHarness} from './claude';
import {agentFor} from './harnesses';
import {DEFAULT_CONFIG, mergeConfig} from '../config';
import {hostSandbox} from './host-sandbox';
import {sandboxSite, workerAllowance} from './sandboxes';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const ok = (stdout = ''): CommandResult => ({stdout, stderr: '', exitCode: 0});

describe('the host sandbox', () => {
  test('the host sandbox runs a worker in a worktree as the runner did before', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'forger-host-'));
    dirs.push(stateDir);
    const git: string[] = [];
    const box = hostSandbox(cmd => {
      git.push(cmd);
      return cmd.includes('rev-parse') ? {stdout: '', stderr: '', exitCode: 1} : ok();
    });
    const workspace = box.prepare({ticket: 'issue-7', baseBranch: 'main', stateDir});
    expect(workspace).toEqual({ok: true, ticket: 'issue-7', path: join(stateDir, 'worktrees', 'issue-7')});
    expect(git.some(c => c.startsWith('git worktree add -b') && c.includes('feat/issue-7') && c.includes('origin/main'))).toBe(true);

    const cwd = tmpdir();
    const done = await box.start({command: 'sh', args: ['-c', 'pwd; echo "$FORGER_X"; cat'], cwd, env: {FORGER_X: 'seen'}, input: 'prompt', timeoutMs: 5000, graceMs: 100}).result;
    expect(done.exitCode).toBe(0);
    expect(done.output).toContain('seen');
    expect(done.output).toContain('prompt');

    const timed = await box.start({command: 'sleep', args: ['30'], cwd, input: '', timeoutMs: 100, graceMs: 100}).result;
    expect(timed.timedOut).toBe(true);

    const running = box.start({command: 'sleep', args: ['30'], cwd, input: '', timeoutMs: 30000, graceMs: 100});
    running.end();
    expect((await running.result).timedOut).toBe(false);

    expect(box.cleanup({ticket: 'issue-7', baseBranch: 'main', stateDir}, false)).toBeNull();
    expect(git.some(c => c.startsWith('git worktree remove --force'))).toBe(true);
  });

  test('a failed worktree is reported, not thrown', () => {
    const box = hostSandbox(() => ({stdout: '', stderr: 'fatal: no remote', exitCode: 1}));
    const w = box.prepare({ticket: 'issue-7', baseBranch: 'main', stateDir: '/nowhere'});
    expect(w.ok).toBe(false);
  });
});

describe('the environment a host worker receives', () => {
  const noGit = (): CommandResult => ok();
  const seen = async (box: Sandbox, extra?: Record<string, string>): Promise<Record<string, string>> => {
    const done = await box.start({command: 'env', args: [], cwd: tmpdir(), env: extra, input: '', timeoutMs: 5000, graceMs: 100}).result;
    expect(done.exitCode).toBe(0);
    return Object.fromEntries(done.output.split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  };
  const host = {PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: '/srv/worker-home', LANG: 'C.UTF-8'};

  test('a host worker does not receive a variable outside the allowed list', async () => {
    const env = await seen(hostSandbox(noGit, undefined, {...host, ENGINE_ONLY_SECRET: 'leak', AWS_SECRET_ACCESS_KEY: 'leak2', FORGER_ROLE: 'worker'}), {FORGER_TICKET: 'issue-7'});
    expect(env.ENGINE_ONLY_SECRET).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.HOME).toBe('/srv/worker-home');
    expect(env.LANG).toBe('C.UTF-8');
    expect(env.FORGER_ROLE).toBe('worker');
    expect(env.FORGER_TICKET).toBe('issue-7');
  });

  test('the tracker token and the app key never reach a worker', async () => {
    const config = mergeConfig({credentials: {github: {app_id_variable: 'MY_APP_ID', app_key_variable: 'MY_APP_KEY'}}});
    const allow = workerAllowance(sandboxSite(config, '/repo', '/plugin'));
    const engine = {
      ...host, GH_TOKEN: 'push-token', ANTHROPIC_API_KEY: 'model-key', JIRA_API_TOKEN: 'tracker-token', JIRA_EMAIL: 'someone',
      FORGER_APP_ID: '1', FORGER_APP_PRIVATE_KEY: 'pem', MY_APP_ID: '2', MY_APP_KEY: 'pem2',
    };
    const env = await seen(hostSandbox(noGit, allow, engine));
    for (const name of ['JIRA_API_TOKEN', 'JIRA_EMAIL', 'FORGER_APP_ID', 'FORGER_APP_PRIVATE_KEY', 'MY_APP_ID', 'MY_APP_KEY']) expect(env[name]).toBeUndefined();
    expect(env.GH_TOKEN).toBe('push-token');
    expect(env.ANTHROPIC_API_KEY).toBe('model-key');
    const defaults = await seen(hostSandbox(noGit, undefined, engine));
    expect(defaults.FORGER_APP_PRIVATE_KEY).toBeUndefined();
    expect(defaults.JIRA_API_TOKEN).toBeUndefined();
  });

  test('a variable named in worker.env reaches the worker', async () => {
    const site = sandboxSite(mergeConfig({worker: {env: ['PROJECT_DB_URL']}}), '/repo', '/plugin');
    const env = await seen(hostSandbox(noGit, workerAllowance(site), {...host, PROJECT_DB_URL: 'postgres://local', OTHER: 'x'}));
    expect(env.PROJECT_DB_URL).toBe('postgres://local');
    expect(env.OTHER).toBeUndefined();
    expect(sandboxSite(DEFAULT_CONFIG, '/repo', '/plugin').workerEnv).toEqual([]);
  });
});

describe('the agent', () => {
  test('the runner starts a worker only through the sandbox seam', async () => {
    const started: SandboxStart[] = [];
    const fake: Sandbox = {
      id: 'fake',
      prepare: r => ({ok: true, ticket: r.ticket, path: '/fake'}),
      cleanup: () => null,
      start: spec => {
        started.push(spec);
        return {result: Promise.resolve({exitCode: 0, signal: null, output: 'done', timedOut: false}), end: () => {}};
      },
    };
    const result = await agentFor(claudeHarness, {}, fake).run({
      prompt: 'p', sessionId: 's', tier: {model: 'standard', budget: 5}, model: 'sonnet', workerCommand: 'forger:auto-ticket',
      cwd: '/fake', timeoutMinutes: 1, killGraceSeconds: 2,
    });
    expect(result.output).toBe('done');
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({command: 'claude', cwd: '/fake', timeoutMs: 60000, graceMs: 2000, input: 'p'});
  });

  test('a worker in a container loads the plugin from the copy in the container', async () => {
    const started: SandboxStart[] = [];
    const container: Sandbox = {
      id: 'docker',
      pluginRoot: '/opt/forger',
      prepare: r => ({ok: true, ticket: r.ticket, path: '/fake'}),
      cleanup: () => null,
      start: spec => {
        started.push(spec);
        return {result: Promise.resolve({exitCode: 0, signal: null, output: '', timedOut: false}), end: () => {}};
      },
    };
    await agentFor(claudeHarness, {}, container).run({
      prompt: 'p', sessionId: 's', tier: {model: 'standard', budget: 5}, model: 'sonnet', workerCommand: 'forger:auto-ticket',
      cwd: '/fake', timeoutMinutes: 1, killGraceSeconds: 2, pluginRoot: '/host/plugin',
    });
    expect(started[0]?.args.slice(-2)).toEqual(['--plugin-dir', '/opt/forger']);
  });
});
