import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CapturingRunner, CommandResult} from '../ports';
import {createWorktree, installWorktreeDependencies, worktreeAt, rebaseOnBase, removeWorktree, ticketBranch, validTicket, worktreePath} from './worktree';
import {LOCKFILE_INSTALLS} from './verify';

const O = {ticket: 'issue-9', baseBranch: 'main', stateDir: '/r/.forger'};
const NO_BRANCH = {'rev-parse': {stdout: '', stderr: '', exitCode: 1}};
const PATH = '/r/.forger/worktrees/issue-9';

const ok = (stdout = ''): CommandResult => ({stdout, stderr: '', exitCode: 0});
const bad = (stderr: string, stdout = ''): CommandResult => ({stdout, stderr, exitCode: 1});

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, {recursive: true, force: true}); });

describe('worktree dependency hashes', () => {
  function fixture(files: string[]) {
    const root = mkdtempSync(join(tmpdir(), 'forger-lockfile-'));
    dirs.push(root);
    mkdirSync(join(root, '.git'));
    for (const file of files) {
      mkdirSync(join(root, file, '..'), {recursive: true});
      writeFileSync(join(root, file), file);
    }
    const record = join(root, '.git/forger-installed-lockfiles.json');
    const calls: string[] = [];
    const run: CapturingRunner = cmd => {
      if (cmd.includes('ls-files')) return ok(files.join('\0'));
      if (cmd.includes('--git-path')) return ok(record);
      calls.push(cmd);
      return ok();
    };
    return {root, record, calls, run};
  }

  for (const {file, command} of LOCKFILE_INSTALLS) {
    test(`uses the verifier's frozen command for ${file}`, () => {
      const t = fixture([file]);
      installWorktreeDependencies(t.root, t.run, () => {});
      expect(t.calls).toEqual([`cd '${t.root}' && ${command}`]);
      expect(JSON.parse(readFileSync(t.record, 'utf-8'))[file]).toMatch(/^[a-f0-9]{64}$/);
    });
  }

  test('installs each nested project in its own directory with verifier lockfile precedence', () => {
    const t = fixture(['engine/bun.lock', 'engine/yarn.lock', 'web app/package-lock.json']);
    installWorktreeDependencies(t.root, t.run, () => {});
    expect(t.calls).toEqual([`cd '${join(t.root, 'engine')}' && bun install --frozen-lockfile`, `cd '${join(t.root, 'web app')}' && npm ci`]);
    installWorktreeDependencies(t.root, t.run, () => {});
    expect(t.calls).toHaveLength(2);
  });

  test('a failed command records no successful hash and is retried', () => {
    const t = fixture(['bun.lock']);
    expect(() => installWorktreeDependencies(t.root, cmd => cmd.includes('bun install') ? bad('registry unavailable') : t.run(cmd), () => {})).toThrow('registry unavailable');
    expect(existsSync(t.record)).toBe(false);
    installWorktreeDependencies(t.root, t.run, () => {});
    expect(t.calls).toHaveLength(1);
  });

  test('a command that rewrites its lockfile is refused and records no success', () => {
    const t = fixture(['bun.lock']);
    expect(() => installWorktreeDependencies(t.root, cmd => {
      if (cmd.includes('bun install')) writeFileSync(join(t.root, 'bun.lock'), 'changed');
      return t.run(cmd);
    }, () => {})).toThrow('changed during installation');
    expect(existsSync(t.record)).toBe(false);
  });

  test('an unreadable or invalid hash record cannot suppress installation', () => {
    const t = fixture(['bun.lock']);
    for (const contents of ['{', 'null', '[]']) {
      writeFileSync(t.record, contents);
      installWorktreeDependencies(t.root, t.run, () => {});
    }
    expect(t.calls).toHaveLength(3);
  });

  test('a project with no live lockfile runs no install or metadata lookup', () => {
    const t = fixture(['bun.lock']);
    rmSync(join(t.root, 'bun.lock'));
    installWorktreeDependencies(t.root, cmd => {
      expect(cmd).not.toContain('--git-path');
      return t.run(cmd);
    }, () => {});
    expect(t.calls).toEqual([]);
  });
});

function fake(replies: Record<string, CommandResult>): {run: CapturingRunner; calls: string[]} {
  const calls: string[] = [];
  return {
    calls,
    run: cmd => {
      calls.push(cmd);
      const key = Object.keys(replies).find(k => cmd.includes(k));
      return key ? replies[key] : ok();
    },
  };
}

describe('names', () => {
  test('branch and path follow the ticket', () => {
    expect(ticketBranch('issue-9')).toBe('feat/issue-9');
    expect(worktreePath('/r/.forger', 'issue-9')).toBe(PATH);
  });
  test('ticket ids with separators or shell syntax are refused', () => {
    expect(validTicket('issue-9')).toBe(true);
    for (const t of ['', '../x', 'a/b', 'a;rm', 'a b', '-x', 'a..b']) expect(validTicket(t)).toBe(false);
  });
});

const LISTED = (branch: string) =>
  `worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree ${PATH}\nHEAD def\n${branch}\n`;

describe('worktreeAt', () => {
  test('what git lists at a path is read from the porcelain output: nothing, the ticket\'s worktree, or something else', () => {
    expect(worktreeAt('', PATH, 'feat/issue-9')).toEqual({kind: 'none'});
    expect(worktreeAt(LISTED('branch refs/heads/feat/issue-9').replace(PATH, '/other'), PATH, 'feat/issue-9')).toEqual({kind: 'none'});
    expect(worktreeAt(LISTED('branch refs/heads/feat/issue-9'), PATH, 'feat/issue-9')).toEqual({kind: 'ticket'});
    expect(worktreeAt(LISTED('branch refs/heads/feat/issue-1'), PATH, 'feat/issue-9')).toEqual({kind: 'other', checkedOut: 'feat/issue-1'});
    expect(worktreeAt(LISTED('detached'), PATH, 'feat/issue-9')).toEqual({kind: 'other', checkedOut: 'a detached head'});
  });
});

describe('createWorktree', () => {
  test('a fetch the remote did not answer is marked as one to wait out, and no other failure is', () => {
    const failing = (stderr: string, exitCode = 128) => createWorktree(fake({fetch: {stdout: '', stderr, exitCode}}).run, O);
    for (const stderr of ["fatal: unable to access 'u': Could not resolve host: h", "fatal: unable to access 'u': Failed to connect to h: Couldn't connect to server", 'fatal: the remote end hung up unexpectedly']) {
      expect(failing(stderr).unreachable).toBe(true);
    }
    expect(failing('timed out after 120s', 124).unreachable).toBe(true);
    for (const stderr of ["fatal: couldn't find remote ref main", "fatal: 'origin' does not appear to be a git repository"]) {
      expect(failing(stderr).unreachable).toBeUndefined();
    }
  });
  test("a worktree already at the ticket's path on the ticket's branch is used as it is, and nothing is added", () => {
    const {run, calls} = fake({'worktree list': ok(LISTED('branch refs/heads/feat/issue-9'))});
    expect(createWorktree(run, O)).toEqual({ok: true, ticket: 'issue-9', branch: 'feat/issue-9', path: PATH, error: null, reused: true});
    expect(calls.some(c => /worktree add|reset|clean|stash|checkout|worktree remove/.test(c))).toBe(false);
  });
  test('a path that holds another branch is an error that names the path and the branch', () => {
    const {run, calls} = fake({'worktree list': ok(LISTED('branch refs/heads/feat/issue-1'))});
    const r = createWorktree(run, O);
    expect(r.ok).toBe(false);
    expect(r.error).toContain(PATH);
    expect(r.error).toContain('feat/issue-1');
    expect(calls.some(c => c.includes('worktree add'))).toBe(false);
  });
  test('fetches the base, then adds the worktree on a new branch from it', () => {
    const {run, calls} = fake(NO_BRANCH);
    expect(createWorktree(run, O)).toEqual({ok: true, ticket: 'issue-9', branch: 'feat/issue-9', path: PATH, error: null});
    expect(calls).toEqual([
      `git fetch origin 'main'`,
      'git worktree list --porcelain',
      `git rev-parse --verify --quiet 'refs/heads/feat/issue-9'`,
      `git worktree add -b 'feat/issue-9' '${PATH}' 'origin/main'`,
    ]);
  });
  test('a branch left by an earlier attempt is checked out, not created again', () => {
    const {run, calls} = fake({});
    expect(createWorktree(run, O)).toMatchObject({ok: true, error: null});
    expect(calls.at(-1)).toBe(`git worktree add '${PATH}' 'feat/issue-9'`);
  });
  test('a branch left with no commit of its own starts again from the base', () => {
    const {run, calls} = fake({'rev-list': ok('0\n')});
    expect(createWorktree(run, O)).toEqual({ok: true, ticket: 'issue-9', branch: 'feat/issue-9', path: PATH, error: null, restarted: true});
    expect(calls).toContain(`git rev-list --count 'origin/main'..'feat/issue-9'`);
    expect(calls.at(-1)).toBe(`git worktree add -B 'feat/issue-9' '${PATH}' 'origin/main'`);
    expect(calls.some(c => /reset|clean|stash|checkout|branch -[dD]/.test(c))).toBe(false);
  });
  test('a branch with a commit of its own is checked out where it is', () => {
    const {run, calls} = fake({'rev-list': ok('2\n')});
    expect(createWorktree(run, O)).toEqual({ok: true, ticket: 'issue-9', branch: 'feat/issue-9', path: PATH, error: null});
    expect(calls.at(-1)).toBe(`git worktree add '${PATH}' 'feat/issue-9'`);
  });
  test('a count that cannot be read checks the branch out where it is', () => {
    for (const reply of [bad('fatal: bad revision'), ok('')]) {
      const {run, calls} = fake({'rev-list': reply});
      expect(createWorktree(run, O)).toMatchObject({ok: true, error: null});
      expect(calls.at(-1)).toBe(`git worktree add '${PATH}' 'feat/issue-9'`);
    }
  });
  test("git's progress on stderr with a zero exit is a created worktree, not an error", () => {
    const {run} = fake({...NO_BRANCH, 'worktree add': {stdout: '', stderr: "Preparing worktree (new branch 'feat/issue-9')", exitCode: 0}});
    expect(createWorktree(run, O)).toEqual({ok: true, ticket: 'issue-9', branch: 'feat/issue-9', path: PATH, error: null});
  });
  test('a failure names the fatal line, not the progress line before it', () => {
    const {run} = fake({
      ...NO_BRANCH,
      'worktree add': bad(`Preparing worktree (new branch 'feat/issue-9')\nfatal: '${PATH}' already exists`),
    });
    expect(createWorktree(run, O)).toMatchObject({ok: false, error: `fatal: '${PATH}' already exists`});
  });
  test('never runs a command that moves the main checkout', () => {
    const {run, calls} = fake({});
    createWorktree(run, O);
    expect(calls.some(c => /checkout|switch|reset|rebase|pull/.test(c))).toBe(false);
  });
  test('a failed fetch stops before adding', () => {
    const {run, calls} = fake({fetch: bad('no network')});
    const r = createWorktree(run, O);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('fetch failed: no network');
    expect(calls).toHaveLength(1);
  });
  test('a branch that exists is reported', () => {
    const {run} = fake({...NO_BRANCH, 'worktree add': bad("fatal: a branch named 'feat/issue-9' already exists")});
    expect(createWorktree(run, O)).toMatchObject({ok: false, error: expect.stringContaining('already exists')});
  });
  test('an unusable ticket runs nothing', () => {
    const {run, calls} = fake({});
    expect(createWorktree(run, {...O, ticket: '../x'}).ok).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('removeWorktree', () => {
  test('removes the worktree and leaves the branch', () => {
    const {run, calls} = fake({});
    expect(removeWorktree(run, O)).toMatchObject({ok: true, path: PATH, error: null});
    expect(calls).toEqual([`git worktree remove --force '${PATH}'`]);
  });
  test('a missing worktree is an error', () => {
    const {run} = fake({'worktree remove': bad("fatal: '/x' is not a working tree")});
    expect(removeWorktree(run, O)).toMatchObject({ok: false, error: expect.stringContaining('not a working tree')});
  });
});

describe('rebaseOnBase', () => {
  test('clean: fetch then rebase inside the worktree', () => {
    const {run, calls} = fake({});
    expect(rebaseOnBase(run, O)).toEqual({status: 'clean', ticket: 'issue-9', branch: 'feat/issue-9', path: PATH, onto: 'origin/main', next: null});
    expect(calls).toEqual([
      `git -C '${PATH}' fetch origin 'main'`,
      `git -C '${PATH}' rev-parse HEAD`,
      `git -C '${PATH}' rebase 'origin/main'`,
      `git -C '${PATH}' rev-parse HEAD`,
    ]);
  });
  test('rebase that rewrites the branch reports the force-with-lease push as next', () => {
    const heads = ['aaa', 'bbb'];
    const run: CapturingRunner = cmd => (cmd.includes('rev-parse') ? ok(heads.shift() ?? '') : ok());
    expect(rebaseOnBase(run, O)).toMatchObject({status: 'clean', next: 'git push --force-with-lease origin feat/issue-9'});
  });
  test('conflict lists the unmerged files', () => {
    const {run, calls} = fake({
      ' rebase ': bad('CONFLICT (content): Merge conflict in a.ts'),
      'diff --name-only': ok('a.ts\ndocs/b.md\n'),
    });
    const r = rebaseOnBase(run, O);
    expect(r).toMatchObject({status: 'conflict', files: ['a.ts', 'docs/b.md']});
    expect(calls.every(c => c.startsWith(`git -C '${PATH}'`))).toBe(true);
  });
  test('a rebase that fails without conflicts is an error, not a conflict', () => {
    const {run} = fake({' rebase ': bad('fatal: invalid upstream'), 'diff --name-only': ok('')});
    expect(rebaseOnBase(run, O)).toMatchObject({status: 'error', error: 'fatal: invalid upstream'});
  });
  test('a failed fetch is an error and no rebase runs', () => {
    const {run, calls} = fake({fetch: bad('offline')});
    expect(rebaseOnBase(run, O)).toMatchObject({status: 'error', error: 'fetch failed: offline'});
    expect(calls).toHaveLength(1);
  });
});
