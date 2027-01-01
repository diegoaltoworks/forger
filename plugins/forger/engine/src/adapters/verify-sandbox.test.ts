import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {Sandbox, SandboxStart} from '../ports';
import {agentFor} from './harnesses';
import {findHarness} from './harnesses';
import {githubToken, postStatusAsApp} from './github-token';
import {runArgs, runEnv} from './docker-plan';
import {dropGoneForgerEntries, installedForger} from '../packs';

function recordingSandbox(): {box: Sandbox; starts: SandboxStart[]} {
  const starts: SandboxStart[] = [];
  const box: Sandbox = {
    id: 'fake',
    prepare: r => ({ok: true, ticket: r.ticket, path: '/x'}),
    start(spec) {
      starts.push(spec);
      return {result: Promise.resolve({exitCode: 0, signal: null, output: '', timedOut: false}), end() {}};
    },
    cleanup: () => null,
  };
  return {box, starts};
}

describe('the verifier in a sandbox', () => {
  test('verify starts its run through the sandbox seam with a read-only token', async () => {
    const {box, starts} = recordingSandbox();
    const agent = agentFor(findHarness('claude'), {}, box);
    await agent.run({prompt: 'p', sessionId: 's', tier: {model: 'deep', budget: 1}, model: 'opus', workerCommand: 'forger:verify', cwd: '/scratch/verify-5-a', timeoutMinutes: 2, killGraceSeconds: 3, readOnly: true, ref: 'pull/5/head'});
    expect(starts).toHaveLength(1);
    expect(starts[0]?.readOnly).toBe(true);
    expect(starts[0]?.ref).toBe('pull/5/head');
    expect(starts[0]?.timeoutMs).toBe(120000);
    expect(starts[0]?.graceMs).toBe(3000);
  });

  test('a worker run is not read-only', async () => {
    const {box, starts} = recordingSandbox();
    await agentFor(findHarness('claude'), {}, box).run({prompt: 'p', sessionId: 's', tier: {model: 'deep', budget: 1}, model: 'opus', workerCommand: 'x', cwd: '/w', timeoutMinutes: 1, killGraceSeconds: 1});
    expect(starts[0]?.readOnly).toBeUndefined();
  });

  test('a read-only app token asks GitHub for read permissions only', async () => {
    const bodies: unknown[] = [];
    const api = {
      async request(method: 'GET' | 'POST', _path: string, _b: string, body?: unknown) {
        if (method === 'GET') return {status: 200, body: {id: 9}};
        bodies.push(body);
        return {status: 201, body: {token: 'ro'}};
      },
    };
    const {generateKeyPairSync} = await import('crypto');
    const key = generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey.export({type: 'pkcs1', format: 'pem'}).toString();
    const github = {source: 'app' as const, variable: 'GH_TOKEN', read_variable: 'GH_READ_TOKEN', app_id_variable: 'ID', app_key_variable: 'KEY'};
    const env = {ID: '1', KEY: key};
    const origin = 'https://github.com/acme/widgets.git';
    await githubToken({github, env, origin, api, nowSeconds: 1, readOnly: true});
    await githubToken({github, env, origin, api, nowSeconds: 1});
    const perms = (bodies[0] as {permissions: Record<string, string>}).permissions;
    expect(Object.values(perms).every(v => v === 'read')).toBe(true);
    expect((bodies[1] as {permissions?: unknown}).permissions).toBeUndefined();
  });

  test('a read-only env token comes from its own variable, never the write token', async () => {
    const github = {source: 'env' as const, variable: 'GH_TOKEN', read_variable: 'GH_READ_TOKEN', app_id_variable: 'a', app_key_variable: 'b'};
    const api = {request: async () => ({status: 500, body: null})};
    const common = {github, origin: 'o', api, nowSeconds: 1, readOnly: true};
    expect(await githubToken({...common, env: {GH_TOKEN: 'write'}})).toEqual({ok: true, token: null});
    expect(await githubToken({...common, env: {GH_TOKEN: 'write', GH_READ_TOKEN: 'read'}})).toEqual({ok: true, token: 'read'});
  });

  test('the container checks out the ref it is given', () => {
    const input = {name: 'n', image: 'i', repoKey: 'k', origin: 'https://x/y', baseBranch: 'main', branch: 'b', command: 'c', args: [], passthrough: [], ref: 'pull/5/head'};
    expect(runArgs(input).join(' ')).toContain('FORGER_REF');
    expect(runEnv(input, undefined).FORGER_REF).toBe('pull/5/head');
    expect(runEnv({origin: 'https://x/y', baseBranch: 'main', branch: 'b'}, undefined).FORGER_REF).toBeUndefined();
  });
});

const scratch: string[] = [];
afterEach(() => {
  for (const d of scratch.splice(0)) rmSync(d, {recursive: true, force: true});
});

function homeWith(plugins: Record<string, unknown[]>): {home: string; record: string} {
  const home = mkdtempSync(join(tmpdir(), 'forger-record-'));
  scratch.push(home);
  mkdirSync(join(home, '.claude', 'plugins'), {recursive: true});
  const record = join(home, '.claude', 'plugins', 'installed_plugins.json');
  writeFileSync(record, JSON.stringify({version: 2, plugins}));
  return {home, record};
}

const entry = (scope: string, projectPath?: string) => ({scope, ...(projectPath ? {projectPath} : {}), installPath: '/cache/forger/0.3.0'});
const entriesOf = (record: string, key: string): Array<{scope: string; projectPath?: string}> => JSON.parse(readFileSync(record, 'utf-8')).plugins[key];

describe('the plugin record', () => {
  test('a worker and a verifier started by the engine add no entry to the plugin record', async () => {
    const {home, record} = homeWith({'forger@forger': [entry('user')]});
    const adding: Sandbox = {
      id: 'fake',
      prepare: r => ({ok: true, ticket: r.ticket, path: '/x'}),
      start(spec) {
        const plugins = JSON.parse(readFileSync(record, 'utf-8'));
        plugins.plugins['forger@forger'].push(entry('local', spec.cwd));
        writeFileSync(record, JSON.stringify(plugins));
        return {result: Promise.resolve({exitCode: 0, signal: null, output: '', timedOut: false}), end() {}};
      },
      cleanup: () => null,
    };
    const agent = agentFor(findHarness('claude'), {}, adding, home);
    const base = {prompt: 'p', sessionId: 's', tier: {model: 'deep', budget: 1}, model: 'opus', workerCommand: 'forger:auto-ticket', timeoutMinutes: 2, killGraceSeconds: 3};
    await agent.run({...base, cwd: '/wt/issue-5'});
    await agent.run({...base, cwd: '/scratch/verify-5-a', readOnly: true, ref: 'pull/5/head'});
    expect(entriesOf(record, 'forger@forger')).toEqual([entry('user')]);
  });

  test('a folder the record already named before the run keeps its entry', async () => {
    const {home, record} = homeWith({'forger@forger': [entry('user'), entry('local', '/repo')]});
    const {box} = recordingSandbox();
    await agentFor(findHarness('claude'), {}, box, home).run({prompt: 'p', sessionId: 's', tier: {model: 'deep', budget: 1}, model: 'opus', workerCommand: 'x', cwd: '/repo', timeoutMinutes: 2, killGraceSeconds: 3});
    expect(entriesOf(record, 'forger@forger')).toHaveLength(2);
  });

  test('gc removes per-folder plugin entries whose folder is gone and keeps the rest, with a backup', () => {
    const live = mkdtempSync(join(tmpdir(), 'forger-live-'));
    scratch.push(live);
    const other = [entry('local', '/gone/for/another')];
    const {home, record} = homeWith({'forger@forger': [entry('user'), entry('local', '/gone/a'), entry('project', '/gone/b'), entry('local', live)], 'other@m': other});
    const before = readFileSync(record, 'utf-8');
    expect(dropGoneForgerEntries(home)).toBe(2);
    expect(entriesOf(record, 'forger@forger').map(e => e.projectPath)).toEqual([undefined, live]);
    expect(entriesOf(record, 'other@m')).toEqual(other);
    expect(readFileSync(`${record}.forger-backup`, 'utf-8')).toBe(before);
    expect(existsSync(`${record}.forger-tmp`)).toBe(false);
    expect(dropGoneForgerEntries(home)).toBe(0);
  });

  test('gc leaves a record it cannot read as it is', () => {
    const {home, record} = homeWith({});
    writeFileSync(record, '{nope');
    expect(dropGoneForgerEntries(home)).toBe(0);
    expect(readFileSync(record, 'utf-8')).toBe('{nope');
  });

  test('installedForger reads the user-scope entry', () => {
    const {home} = homeWith({'forger@forger': [{scope: 'local', projectPath: '/wt/x', installPath: '/old/0.1.0'}, {scope: 'user', installPath: '/new/0.5.0'}]});
    expect(installedForger(home)?.folder).toBe('/new/0.5.0');
  });
});

describe('the verify status as the app', () => {
  const github = {source: 'app' as const, variable: 'GH_TOKEN', read_variable: 'GH_READ_TOKEN', app_id_variable: 'ID', app_key_variable: 'KEY'};
  const origin = 'https://github.com/acme/widgets.git';
  async function appScene(statusAnswer = 201) {
    const {generateKeyPairSync} = await import('crypto');
    const key = generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey.export({type: 'pkcs1', format: 'pem'}).toString();
    const posts: {path: string; bearer: string; body: unknown}[] = [];
    const api = {
      async request(method: 'GET' | 'POST', path: string, bearer: string, body?: unknown) {
        if (method === 'GET') return {status: 200, body: {id: 9, permissions: {contents: 'write', statuses: 'write', checks: 'write', administration: 'write', metadata: 'read'}}};
        posts.push({path, bearer, body});
        return path.includes('/statuses/') ? {status: statusAnswer, body: {}} : {status: 201, body: {token: 'minted'}};
      },
    };
    return {input: {github, env: {ID: '1', KEY: key}, origin, api, nowSeconds: 1}, posts};
  }

  test('is posted with a token that can only write statuses', async () => {
    const {input, posts} = await appScene();
    const status = {state: 'success', context: 'forger/verify', description: 'verdict: pass'};
    expect(await postStatusAsApp(input, 'abc', status)).toBeNull();
    expect(posts[0]?.body).toEqual({repositories: ['widgets'], permissions: {statuses: 'write', metadata: 'read'}});
    expect(posts[1]).toEqual({path: '/repos/acme/widgets/statuses/abc', bearer: 'minted', body: status});
  });

  test('a refusal is returned', async () => {
    const {input} = await appScene(403);
    expect(await postStatusAsApp(input, 'abc', {state: 'success', context: 'c', description: 'd'})).toContain('HTTP 403');
  });

  test("a worker's app token cannot write a status or a check, nor administer", async () => {
    const {input, posts} = await appScene();
    await githubToken(input);
    expect(posts[0]?.body).toEqual({repositories: ['widgets'], permissions: {contents: 'write', statuses: 'read', checks: 'read', metadata: 'read'}});
  });
});
