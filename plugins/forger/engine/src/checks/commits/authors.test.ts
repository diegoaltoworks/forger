import {describe, expect, test} from 'bun:test';
import {mkdtempSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {main, type PullRequestCommit} from './authors';

const ALLOWED = ['owner-account', 'dependabot[bot]'];

const commit = (sha: string, login: string | null, message = 'feat: a thing'): PullRequestCommit => ({
  sha,
  author: login === null ? null : {login},
  commit: {message, author: {name: 'A Name'}},
});

function run(commits: PullRequestCommit[], total = commits.length): {code: number; out: string} {
  const file = join(mkdtempSync(join(tmpdir(), 'authors-')), 'commits.json');
  writeFileSync(file, JSON.stringify(commits));
  const printed: string[] = [];
  const code = main([file, String(total), ...ALLOWED], l => printed.push(l));
  return {code, out: printed.join('\n')};
}

describe('commit authors', () => {
  test('a commit by another account fails and is named', () => {
    const {code, out} = run([commit('aaaaaaaaaaaa1111', 'owner-account'), commit('bbbbbbbbbbbb2222', 'someone-else', 'fix: the other')]);
    expect(code).toBe(1);
    expect(out).toContain('bbbbbbbbbbbb fix: the other: the author is someone-else');
    expect(out).not.toContain('aaaaaaaaaaaa');
  });

  test('a commit whose email belongs to no account fails and is named', () => {
    const {code, out} = run([commit('cccccccccccc3333', null)]);
    expect(code).toBe(1);
    expect(out).toContain('cccccccccccc feat: a thing: no account matches the author "A Name"');
  });

  test('a Co-authored-by line fails and the commit is named', () => {
    const {code, out} = run([commit('dddddddddddd4444', 'owner-account', 'feat: pair\n\nbody\n\nco-authored-by: B <b@example.com>')]);
    expect(code).toBe(1);
    expect(out).toContain('dddddddddddd feat: pair: the message has a Co-authored-by line');
  });

  test('a message that only mentions the trailer in a sentence passes', () => {
    expect(run([commit('e1', 'owner-account', 'docs: why a Co-authored-by line fails')]).code).toBe(0);
  });

  test('commits by the allowed accounts pass', () => {
    const {code, out} = run([commit('f1', 'owner-account'), commit('f2', 'dependabot[bot]')]);
    expect(code).toBe(0);
    expect(out).toBe('');
  });

  test('a list shorter than the pull request fails', () => {
    const {code, out} = run([commit('g1', 'owner-account')], 2);
    expect(code).toBe(1);
    expect(out).toContain('read 1 of 2 commit(s)');
  });

  test('a run with no allowed account is an error', () => {
    expect(() => main(['commits.json', '1'], () => {})).toThrow('usage');
  });
});
