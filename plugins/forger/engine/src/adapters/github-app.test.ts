import {describe, expect, test} from 'bun:test';
import {generateKeyPairSync} from 'crypto';

import {mergeConfig} from '../config';
import {answerAsChild, appLoginReader, parseAnswer, readAppLogin} from './github-app';
import type {GithubApi} from './github-token';

const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}, publicKeyEncoding: {type: 'spki', format: 'pem'}});
const github = mergeConfig({credentials: {github: {source: 'app'}}}).credentials.github;
const envOf = (id: string) => ({FORGER_APP_ID: id, FORGER_APP_PRIVATE_KEY: privateKey});
const answering = (status: number, body: unknown): GithubApi => ({request: async () => ({status, body})});

describe('the name of the GitHub App', () => {
  test('is read from the app itself, in the form pull requests name their author', async () => {
    const asked: string[] = [];
    const api: GithubApi = {
      async request(method, path, bearer) {
        asked.push(`${method} ${path} ${bearer.split('.').length}`);
        return {status: 200, body: {slug: 'my-loop', name: 'My Loop'}};
      },
    };
    expect(await readAppLogin({github, env: envOf('1'), api, nowSeconds: 1})).toEqual({login: 'app/my-loop'});
    expect(asked).toEqual(['GET /app 3']);
  });

  test('a refusal, a shapeless answer, a bad key and a dead network each give a reason', async () => {
    const read = (api: GithubApi, env: Record<string, string> = envOf('1')) => readAppLogin({github, env, api, nowSeconds: 1});
    expect(await read(answering(401, null))).toEqual({error: 'GitHub answered HTTP 401'});
    expect(await read(answering(200, {slug: 'not a slug'}))).toEqual({error: 'GitHub gave no name for the app'});
    expect(await read(answering(200, {slug: 'x'}), {FORGER_APP_ID: '1', FORGER_APP_PRIVATE_KEY: 'junk'})).toHaveProperty('error');
    expect(await read({request: () => Promise.reject(new Error('offline'))})).toEqual({error: 'offline'});
  });

  test('the child reads the two variables it is given the names of, and its answer is read back', async () => {
    const names = ['FORGER_APP_ID', 'FORGER_APP_PRIVATE_KEY'];
    const api = answering(200, {slug: 'my-loop'});
    expect(parseAnswer(await answerAsChild(names, envOf('1'), api), 0)).toEqual({login: 'app/my-loop'});
    expect(parseAnswer(await answerAsChild([], envOf('1'), api), 0)).toEqual({error: 'its id or its key is not in the environment'});
    expect(parseAnswer('', null)).toEqual({error: 'GitHub did not answer in time'});
    expect(parseAnswer('', 1)).toEqual({error: 'the read ended with exit 1'});
  });

  test('is asked for once in a process, however many readers there are', () => {
    let asked = 0;
    const ask = () => (asked++, {login: 'app/once'});
    const reader = () => appLoginReader(github, envOf('once'), () => {}, ask);
    expect([reader()(), reader()()]).toEqual(['app/once', 'app/once']);
    expect(asked).toBe(1);
  });

  test('a failed read is told once and tried again', () => {
    const told: string[] = [];
    const answers = [{error: 'offline'}, {error: 'offline'}, {login: 'app/late'}];
    const read = appLoginReader(github, envOf('late'), line => void told.push(line), () => answers.shift() ?? {error: 'asked too often'});
    expect([read(), read(), read(), read()]).toEqual([null, null, 'app/late', 'app/late']);
    expect(told).toEqual([expect.stringContaining('offline')]);
  });

  test('is not asked for without an app, or without its id and key', () => {
    const ask = () => {
      throw new Error('asked');
    };
    expect(appLoginReader(mergeConfig({}).credentials.github, envOf('2'), () => {}, ask)()).toBeNull();
    expect(appLoginReader(github, {}, () => {}, ask)()).toBeNull();
  });

  test('the real read runs in a child process and reports what stopped it', () => {
    const told: string[] = [];
    const env = {...process.env, FORGER_APP_ID: 'child', FORGER_APP_PRIVATE_KEY: 'junk'};
    expect(appLoginReader(github, env, line => void told.push(line))()).toBeNull();
    expect(told).toHaveLength(1);
    expect(told[0]).not.toContain('junk');
  });
});
