import {describe, expect, test} from 'bun:test';

import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {TIMED_OUT_EXIT, isNetworkGit} from '../ports';
import {execCapture, execProbe, execRunner, logNetworkGit} from './exec';

/** A `git` on PATH that records each call and then hangs in a child of its own, as a silent connection does. */
function hangingGit(seconds: string): {dir: string; env: Record<string, string>; calls: () => string[]; pids: () => number[]} {
  const dir = mkdtempSync(join(tmpdir(), 'forger-git-'));
  writeFileSync(join(dir, 'git'), `#!/bin/sh\necho "$@" >> '${dir}/calls'\nsleep ${seconds} &\necho $! >> '${dir}/pids'\nwait\necho done\n`);
  chmodSync(join(dir, 'git'), 0o755);
  const lines = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf-8').trim().split('\n') : []);
  return {dir, env: {PATH: `${dir}:${process.env.PATH}`}, calls: () => lines('calls'), pids: () => lines('pids').map(Number)};
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    // A killed process nobody has reaped yet still answers signal 0.
    return !/\) Z /.test(existsSync(`/proc/${pid}/stat`) ? readFileSync(`/proc/${pid}/stat`, 'utf-8') : '');
  } catch {
    return false;
  }
};

describe('the limit on network git commands', () => {
  test('a network git command that passes its limit is ended and counts as failed', () => {
    const git = hangingGit('30');
    const logged: string[] = [];
    const limit = {limitSeconds: 0.5, log: (m: string) => logged.push(m)};
    const started = Date.now();
    const r = execCapture(git.dir, git.env, limit)('git fetch origin main');
    expect(r).toEqual({stdout: '', stderr: 'timed out after 0.5s', exitCode: 124});
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(git.pids().filter(alive)).toEqual([]);
    expect(logged[0]).toContain('`git fetch origin main` ran ');
    rmSync(git.dir, {recursive: true, force: true});
  });

  test('a network git command that timed out is tried once more', () => {
    const git = hangingGit('30');
    const logged: string[] = [];
    expect(execCapture(git.dir, git.env, {limitSeconds: 0.5, log: m => logged.push(m)})('git ls-remote --heads origin x').exitCode).toBe(124);
    expect(git.calls()).toEqual(['ls-remote --heads origin x', 'ls-remote --heads origin x']);
    expect(logged.map(m => m.endsWith('trying once more'))).toEqual([true, false]);
    rmSync(git.dir, {recursive: true, force: true});
  });

  test('a git command that is not a network command has no limit', () => {
    const git = hangingGit('1');
    const logged: string[] = [];
    const r = execCapture(git.dir, git.env, {limitSeconds: 0.2, log: m => logged.push(m)})('git status --porcelain');
    expect(r).toEqual({stdout: 'done', stderr: '', exitCode: 0});
    expect(logged).toEqual([]);
    rmSync(git.dir, {recursive: true, force: true});
  });

  test('a network git command within its limit answers as any command does', () => {
    const run = execCapture(tmpdir(), undefined, {limitSeconds: 30, log: () => {}});
    const r = run('git ls-remote /nowhere/at/all');
    expect(r.exitCode).toBe(128);
    expect(r.stderr).toContain('fatal:');
  });

  test('the network commands are told from the others, behind git options too', () => {
    for (const c of ['git fetch origin main', "git -C '/a b/it'\\''s' fetch origin", 'git -c a=b push --quiet origin x', 'git ls-remote --heads origin x', 'git pull', 'git --no-pager clone u']) expect(isNetworkGit(c)).toBe(true);
    for (const c of ['git status', 'git log --grep fetch', 'git -C /x rebase origin/main', 'git stash push', 'git worktree add x', 'gh pr view 1', 'echo git fetch']) expect(isNetworkGit(c)).toBe(false);
  });
});

describe('execCapture', () => {
  const run = execCapture(tmpdir());

  test('a success gives trimmed stdout and exit 0', () => {
    expect(run('echo hi')).toEqual({stdout: 'hi', stderr: '', exitCode: 0});
  });

  test('a failure keeps its stderr and exit code', () => {
    expect(run("sh -c 'echo partial; echo why >&2; exit 3'")).toEqual({stdout: 'partial', stderr: 'why', exitCode: 3});
  });
});

describe('logNetworkGit', () => {
  test('says the message on stderr', () => {
    const lines: unknown[] = [];
    const real = console.error;
    console.error = (...args: unknown[]) => void lines.push(...args);
    try {
      logNetworkGit('git fetch timed out');
    } finally {
      console.error = real;
    }
    expect(lines).toEqual(['git fetch timed out']);
  });
});

describe('execProbe', () => {
  test('a passing command gives trimmed stdout and exit 0', () => {
    expect(execProbe('echo hi', tmpdir(), 5000)).toEqual({stdout: 'hi', stderr: '', exitCode: 0});
  });

  test('a failing command keeps its output and exit code', () => {
    expect(execProbe("sh -c 'echo partial; echo why >&2; exit 3'", tmpdir(), 5000)).toEqual({stdout: 'partial', stderr: 'why', exitCode: 3});
  });

  test('a command that outruns its limit is ended and reported as timed out', () => {
    expect(execProbe('sleep 5', tmpdir(), 200)).toEqual({stdout: '', stderr: 'timed out after 0s', exitCode: TIMED_OUT_EXIT});
  });

  test('a command that cannot start in its directory fails with exit 1', () => {
    const result = execProbe('echo hi', join(tmpdir(), 'forger-no-such-dir'), 5000);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
  });
});

describe('execRunner', () => {
  test('gives trimmed stdout, and empty output on a failure', () => {
    const run = execRunner(tmpdir());
    expect(run('echo hi')).toBe('hi');
    expect(run("sh -c 'exit 2' 2>/dev/null")).toBe('');
  });
});

test('every network git command written in the engine source is one the runners limit', () => {
  const src = join(import.meta.dir, '..');
  const written = /[`'"](?:git|\$\{git\})(?: -[Cc] \S+| -C \$\{[^}]+\})* (?:fetch|ls-remote|push|pull|clone)\b[^`'"]*/g;
  const found: string[] = [];
  for (const file of new Bun.Glob('**/*.ts').scanSync(src)) {
    // Shell scripts that run inside a container, advice printed to a person and the hook's refusals are not run by these runners.
    if (/\.test\.ts$|-plan\.ts$|^hooks\/|^cli\/worktree\.ts$/.test(file)) continue;
    for (const [text] of readFileSync(join(src, file), 'utf-8').matchAll(written)) found.push(text.slice(1).replace('${git}', 'git -C x'));
  }
  expect(found.some(c => c.includes('fetch'))).toBe(true);
  expect(found.filter(c => !isNetworkGit(c))).toEqual([]);
});

describe('the quiet test-output switches', () => {
  test('the verifier and the gate run start without the quiet test-output switches', () => {
    const saved = {CLAUDECODE: process.env.CLAUDECODE, REPL_ID: process.env.REPL_ID, AGENT: process.env.AGENT};
    Object.assign(process.env, {CLAUDECODE: '1', REPL_ID: 'r', AGENT: 'a'});
    try {
      const probe = 'echo "[$CLAUDECODE][$REPL_ID][$AGENT][$HOME]"';
      const out = execCapture(tmpdir())(probe).stdout;
      expect(out).toBe(`[][][][${process.env.HOME}]`);
      expect(execCapture(tmpdir(), {AGENT: 'x'})(probe).stdout).toBe(`[][][][${process.env.HOME}]`);
      expect(execRunner(tmpdir())(probe)).toBe(`[][][][${process.env.HOME}]`);
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
});
