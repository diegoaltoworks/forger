import {describe, expect, test} from 'bun:test';
import {mkdtempSync, realpathSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {execCapture} from '../adapters';
import type {CapturingRunner, CommandResult, CommandRunner} from '../ports';
import {worktreeWorkspace} from './worktree-workspace';
import {gcBranches, keepReason, parseWorktrees, renderGc, worktreesDirOf, createWorktree, worktreeAt, rebaseOnBase, removeWorktree, ticketBranch, validTicket, worktreePath} from './worktree';

const O = {ticket: 'issue-9', baseBranch: 'main', stateDir: '/r/.forger'};
const UNPUBLISHED = {'refs/remotes': {stdout: '', stderr: '', exitCode: 1}};
const NO_BRANCH = {'rev-parse': {stdout: '', stderr: '', exitCode: 1}};
const PATH = '/r/.forger/worktrees/issue-9';

const ok = (stdout = ''): CommandResult => ({stdout, stderr: '', exitCode: 0});
const bad = (stderr: string, stdout = ''): CommandResult => ({stdout, stderr, exitCode: 1});

function fake(replies: Record<string, CommandResult>): {run: CapturingRunner; calls: string[]} {
  const calls: string[] = [];
  return {
    calls,
    run: cmd => {
      calls.push(cmd);
      const key = Object.keys(replies).find(k => cmd.includes(k));
      return key ? replies[key]! : ok();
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
      `git fetch origin '+refs/heads/feat/issue-9:refs/remotes/origin/feat/issue-9'`,
      `git rev-parse --verify --quiet 'refs/remotes/origin/feat/issue-9'`,
      `git rev-parse --verify --quiet 'refs/heads/feat/issue-9'`,
      `git worktree add -b 'feat/issue-9' '${PATH}' 'origin/main'`,
    ]);
  });
  test('a branch left by an earlier attempt is checked out, not created again', () => {
    const {run, calls} = fake(UNPUBLISHED);
    expect(createWorktree(run, O)).toMatchObject({ok: true, error: null});
    expect(calls.at(-1)).toBe(`git worktree add '${PATH}' 'feat/issue-9'`);
  });
  test("the worker for a ticket whose pull request is open starts on the pull request's branch", () => {
    const fresh = fake({"--quiet 'refs/heads": bad('')});
    expect(createWorktree(fresh.run, O)).toMatchObject({ok: true, error: null});
    expect(fresh.calls).toContain(`git fetch origin '+refs/heads/feat/issue-9:refs/remotes/origin/feat/issue-9'`);
    expect(fresh.calls.at(-1)).toBe(`git worktree add -b 'feat/issue-9' '${PATH}' 'origin/feat/issue-9'`);
    const empty = fake({'rev-list': ok('0\n')});
    expect(createWorktree(empty.run, O)).toMatchObject({ok: true, restarted: true});
    expect(empty.calls.at(-1)).toBe(`git worktree add -B 'feat/issue-9' '${PATH}' 'origin/feat/issue-9'`);
  });
  test('a branch left with no commit of its own starts again from the base', () => {
    const {run, calls} = fake({...UNPUBLISHED, 'rev-list': ok('0\n')});
    expect(createWorktree(run, O)).toEqual({ok: true, ticket: 'issue-9', branch: 'feat/issue-9', path: PATH, error: null, restarted: true});
    expect(calls).toContain(`git rev-list --count 'origin/main'..'feat/issue-9'`);
    expect(calls.at(-1)).toBe(`git worktree add -B 'feat/issue-9' '${PATH}' 'origin/main'`);
    expect(calls.some(c => /reset|clean|stash|checkout|branch -[dD]/.test(c))).toBe(false);
  });
  test('a branch with a commit of its own is checked out where it is', () => {
    const {run, calls} = fake({...UNPUBLISHED, 'rev-list': ok('2\n')});
    expect(createWorktree(run, O)).toEqual({ok: true, ticket: 'issue-9', branch: 'feat/issue-9', path: PATH, error: null});
    expect(calls.at(-1)).toBe(`git worktree add '${PATH}' 'feat/issue-9'`);
  });
  test('a count that cannot be read checks the branch out where it is', () => {
    for (const reply of [bad('fatal: bad revision'), ok('')]) {
      const {run, calls} = fake({...UNPUBLISHED, 'rev-list': reply});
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

const ROOT = '/r';
const WT = '/r/.forger/worktrees';
const GO = {root: ROOT, worktreesDir: WT};

interface GcWorld {
  branches: Record<string, {tip: string; prs: Array<{state: string; headRefOid: string}>; path?: string; dirty?: boolean}>;
  extraWorktrees?: string;
}

function gcWorld(w: GcWorld): {run: CommandRunner; calls: string[]} {
  const calls: string[] = [];
  const run: CommandRunner = cmd => {
    calls.push(cmd);
    if (cmd.includes('worktree list')) {
      const own = Object.entries(w.branches).filter(([, b]) => b.path).map(([n, b]) => `worktree ${b.path}\nHEAD x\nbranch refs/heads/${n}\n`);
      return [`worktree ${ROOT}\nHEAD x\nbranch refs/heads/main\n`, ...own, w.extraWorktrees ?? ''].join('\n');
    }
    if (cmd.includes('for-each-ref')) return Object.keys(w.branches).join('\n');
    const entry = Object.entries(w.branches).find(([n]) => cmd.includes(`'${n}'`) || cmd.includes(`'refs/heads/${n}'`));
    if (cmd.includes('rev-parse') && entry) return `${entry[1].tip}\n`;
    if (cmd.includes('gh pr list') && entry) return JSON.stringify(entry[1].prs);
    if (cmd.includes('status --porcelain')) {
      const b = Object.values(w.branches).find(x => x.path && cmd.includes(`'${x.path}'`));
      return b?.dirty ? ' M f\n' : '';
    }
    return '';
  };
  return {run, calls};
}

const mergedPr = (head: string) => [{state: 'MERGED', headRefOid: head}];

describe('keepReason', () => {
  test('only a branch whose tip is a merged head, with nothing uncommitted, may go', () => {
    const base = {tip: 'a', prs: [{state: 'MERGED', head: 'a'}], elsewhere: false, dirty: false};
    expect(keepReason(base)).toBeNull();
    expect(keepReason({...base, prs: []})).toBe('no merged pull request');
    expect(keepReason({...base, prs: [{state: 'MERGED', head: 'a'}, {state: 'OPEN', head: 'b'}]})).toBe('an open pull request');
    expect(keepReason({...base, tip: 'b'})).toBe('commits beyond the merged head');
    expect(keepReason({...base, dirty: true})).toBe('uncommitted changes in its worktree');
    expect(keepReason({...base, elsewhere: true})).toBe('checked out in another worktree');
  });
});

describe('gcBranches', () => {
  test('keeps the worktree a running worker stands in', () => {
    const {run, calls} = gcWorld({branches: {'feat/issue-9': {tip: 'h1', prs: mergedPr('h1'), path: `${WT}/issue-9`}}});
    const r = gcBranches(run, {...GO, inUse: 'feat/issue-9'}, {branch: 'feat/issue-9', mergedHead: 'h1'});
    expect(r.kept.map(l => l.why)).toEqual(['a worker is running in its worktree']);
    expect(calls.some(c => c.includes('worktree remove') || c.includes('branch -D'))).toBe(false);
  });

  test("merge removes the ticket's worktree and its local branch when the tip equals the merged head", () => {
    const {run, calls} = gcWorld({branches: {'feat/issue-9': {tip: 'h1', prs: [], path: `${WT}/issue-9`}}});
    const r = gcBranches(run, GO, {branch: 'feat/issue-9', mergedHead: 'h1'});
    expect(r.removed.map(l => l.what)).toEqual([`worktree ${WT}/issue-9`, 'branch feat/issue-9']);
    expect(calls.some(c => c.includes('worktree remove') && c.includes(`${WT}/issue-9`))).toBe(true);
    expect(calls.some(c => c.includes("branch -D 'feat/issue-9'"))).toBe(true);
  });
  test('gc keeps a branch with commits beyond the merged head and says why', () => {
    const {run, calls} = gcWorld({branches: {'feat/issue-9': {tip: 'h2', prs: mergedPr('h1'), path: `${WT}/issue-9`}}});
    const r = gcBranches(run, GO);
    expect(r.removed).toEqual([]);
    expect(r.kept).toEqual([{action: 'kept', what: 'branch feat/issue-9', why: 'commits beyond the merged head'}]);
    expect(calls.some(c => c.includes('worktree remove') || c.includes('branch -D'))).toBe(false);
    expect(renderGc(r)).toBe('kept branch feat/issue-9: commits beyond the merged head');
  });
  test('a worktree with uncommitted changes, an open pull request, or no pull request is kept whole', () => {
    const {run, calls} = gcWorld({
      branches: {
        'feat/issue-1': {tip: 'a', prs: mergedPr('a'), path: `${WT}/issue-1`, dirty: true},
        'feat/issue-2': {tip: 'b', prs: [{state: 'OPEN', headRefOid: 'b'}]},
        'feat/issue-3': {tip: 'c', prs: []},
      },
    });
    const r = gcBranches(run, GO);
    expect(r.removed).toEqual([]);
    expect(r.kept.map(l => l.why)).toEqual(['uncommitted changes in its worktree', 'an open pull request', 'no merged pull request']);
    expect(calls.some(c => c.includes('worktree remove') || c.includes('branch -D'))).toBe(false);
  });
  test('a merged branch with no worktree loses only its branch', () => {
    const {run} = gcWorld({branches: {'feat/issue-4': {tip: 'a', prs: mergedPr('a')}}});
    expect(gcBranches(run, GO).removed.map(l => l.what)).toEqual(['branch feat/issue-4']);
  });
  test('a branch checked out in a worktree outside the ticket folder is kept', () => {
    const {run} = gcWorld({branches: {'feat/issue-5': {tip: 'a', prs: mergedPr('a'), path: '/elsewhere/x'}}});
    expect(gcBranches(run, GO).kept.map(l => l.why)).toEqual(['checked out in another worktree']);
  });
  test('the worktrees folder sits beside the state file', () => {
    expect(worktreesDirOf('/r', '.forger/state.json')).toBe('/r/.forger/worktrees');
    expect(parseWorktrees('worktree /a\nbranch refs/heads/x\n\nworktree /b\ndetached\n')).toEqual([{path: '/a', branch: 'x'}, {path: '/b', branch: null}]);
  });
});

describe('the worktree workspace\'s cleanup', () => {
  const cleanup = (state: 'MERGED' | 'OPEN') => {
    const {run, calls} = gcWorld({branches: {'feat/issue-9': {tip: 'h1', prs: [{state, headRefOid: 'h1'}]}}});
    const workspace = worktreeWorkspace(cmd => ok(run(cmd)));
    expect(workspace.cleanup({ticket: 'issue-9', baseBranch: 'main', stateDir: '/r/.forger'}, false)).toBeNull();
    return calls;
  };

  test('removes the branch of a merged ticket once its worktree is gone', () => {
    const calls = cleanup('MERGED');
    const removed = calls.findIndex(c => c.startsWith('git worktree remove'));
    expect(calls.findIndex(c => c.endsWith("branch -D 'feat/issue-9'"))).toBeGreaterThan(removed);
  });

  test('keeps the branch of a ticket whose pull request is open', () => {
    expect(cleanup('OPEN').some(c => c.includes('branch -D'))).toBe(false);
  });
});

test('gcBranches lists and removes a merged branch through a real shell', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gc-shell-')));
  try {
    const sh = (cmd: string) => {
      const r = execCapture(root)(cmd);
      if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.stderr}`);
      return r.stdout;
    };
    sh('git init -q -b main');
    sh('git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -q --allow-empty --no-verify -m one');
    const worktreesDir = join(root, 'worktrees');
    sh(`git worktree add -q -b feat/issue-9 '${worktreesDir}/issue-9'`);
    const head = sh('git rev-parse HEAD').trim();
    const run: CommandRunner = cmd => (cmd.startsWith('gh ') ? JSON.stringify(mergedPr(head)) : sh(cmd));

    const report = gcBranches(run, {root, worktreesDir});

    expect(report.removed.map(l => l.what)).toEqual([`worktree ${worktreesDir}/issue-9`, 'branch feat/issue-9']);
    expect(sh('git branch --list feat/issue-9')).toBe('');
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
