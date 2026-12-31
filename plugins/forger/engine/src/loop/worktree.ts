/**
 * One git worktree per worker (ADR 0011): the worker builds in its own tree and
 * branch, sharing the object store, so the main checkout is never moved. Every
 * git call goes through the injected runner, and every call that changes a
 * tree names the worktree with `git -C`; the main checkout only gains or loses
 * a worktree entry.
 */

import {createHash} from 'crypto';
import {existsSync, readFileSync, writeFileSync} from 'fs';
import {join} from 'path';

import {TIMED_OUT_EXIT, type CapturingRunner, type CommandResult, type CommandRunner} from '../ports';
import {isUnreachable} from './infra';

export interface WorktreeResult {
  ok: boolean;
  ticket: string;
  branch: string;
  path: string;
  /** Why it failed; null when ok. */
  error: string | null;
  /** True when the fetch failed because the remote did not answer: a wait may heal it. */
  unreachable?: boolean;
  /** True when the ticket's own worktree was already there and is used as it is. */
  reused?: boolean;
  /** True when the ticket's branch had no commit of its own and was started again from the base. */
  restarted?: boolean;
}

/** What git lists at a path: nothing, the ticket's own worktree, or another checkout. */
export type PathHolder = {kind: 'none'} | {kind: 'ticket'} | {kind: 'other'; checkedOut: string};

/** Read `git worktree list --porcelain` for what is at `path` when `branch` is the ticket's. Pure. */
export function worktreeAt(porcelain: string, path: string, branch: string): PathHolder {
  for (const block of porcelain.split(/\n\s*\n/)) {
    const lines = block.split('\n').map(l => l.trim());
    if (!lines.includes(`worktree ${path}`)) continue;
    const ref = lines.find(l => l.startsWith('branch '))?.slice('branch '.length);
    if (ref === `refs/heads/${branch}`) return {kind: 'ticket'};
    return {kind: 'other', checkedOut: ref ? ref.replace(/^refs\/heads\//, '') : 'a detached head'};
  }
  return {kind: 'none'};
}

export type RebaseResult =
  | {status: 'clean'; ticket: string; branch: string; path: string; onto: string; next: string | null}
  | {status: 'conflict'; ticket: string; branch: string; path: string; onto: string; files: string[]}
  | {status: 'error'; ticket: string; branch: string; path: string; onto: string; error: string};

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The branch a ticket is built on: the same name the worker's prompt gives. Pure. */
export function ticketBranch(ticket: string): string {
  return `feat/${ticket}`;
}

/** Where a ticket's worktree lives, beside the engine's state. Pure. */
export function worktreePath(stateDir: string, ticket: string): string {
  return join(stateDir, 'worktrees', ticket);
}

/** A ticket id becomes a path and a branch, so it must not carry separators or shell syntax. Pure. */
export function validTicket(ticket: string): boolean {
  return SAFE.test(ticket) && !ticket.includes('..');
}

export function quote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * The line that says why. Git writes progress ("Preparing worktree ...") to
 * stderr before its `fatal:`, so the first line is often not the reason.
 */
export function failure(r: {stderr: string; stdout: string}): string {
  const lines = (r.stderr || r.stdout || 'command failed').split('\n').map(l => l.trim()).filter(Boolean);
  return lines.find(l => /^(fatal|error):/i.test(l)) ?? lines[0] ?? 'command failed';
}

/** What git says, beyond what gh does, when the remote did not answer. */
const SILENT_REMOTE = /couldn't connect to server|operation timed out|remote end hung up|early EOF|connection closed by|returned error: 50[234]/i;

/** A fetch that failed on time or on the connection, not on a remote or branch that is not there. Pure. */
function remoteUnanswered(r: CommandResult): boolean {
  return r.exitCode === TIMED_OUT_EXIT || isUnreachable(r.stderr) || SILENT_REMOTE.test(r.stderr);
}

export interface WorktreeOptions {
  ticket: string;
  baseBranch: string;
  stateDir: string;
}

/** Create the ticket's worktree and branch from the base branch as the remote has it. */
export function createWorktree(run: CapturingRunner, o: WorktreeOptions): WorktreeResult {
  const branch = ticketBranch(o.ticket);
  const path = worktreePath(o.stateDir, o.ticket);
  const base = {ticket: o.ticket, branch, path};
  if (!validTicket(o.ticket)) return {...base, ok: false, error: `not a usable ticket id: ${o.ticket}`};
  const fetched = run(`git fetch origin ${quote(o.baseBranch)}`);
  if (fetched.exitCode !== 0) return {...base, ok: false, error: `fetch failed: ${failure(fetched)}`, ...(remoteUnanswered(fetched) ? {unreachable: true} : {})};
  // A dead runner leaves its worktree, maybe with uncommitted work: use it, touch nothing in it.
  const listed = run('git worktree list --porcelain');
  if (listed.exitCode === 0) {
    const holder = worktreeAt(listed.stdout, path, branch);
    if (holder.kind === 'ticket') return {...base, ok: true, error: null, reused: true};
    if (holder.kind === 'other') return {...base, ok: false, error: `${path} is a worktree with ${holder.checkedOut} checked out, not ${branch}`};
  }
  // A pull request already open for the ticket holds the work so far: build on its branch, not on a fresh base.
    const published = run(`git fetch origin ${quote(`+refs/heads/${branch}:refs/remotes/origin/${branch}`)}`).exitCode === 0 && run(`git rev-parse --verify --quiet ${quote(`refs/remotes/origin/${branch}`)}`).exitCode === 0;
  const onPr = quote(`origin/${branch}`);
  // An earlier attempt at the ticket leaves its branch behind (removeWorktree
  // keeps it), so a retry checks that branch out rather than failing on -b.
  const exists = run(`git rev-parse --verify --quiet ${quote(`refs/heads/${branch}`)}`).exitCode === 0;
  // A branch with nothing of its own holds no work to lose, and would carry the base as it was then.
  const origin = quote(`origin/${o.baseBranch}`);
  const counted = exists ? run(`git rev-list --count ${origin}..${quote(branch)}`) : null;
  const restart = counted !== null && counted.exitCode === 0 && counted.stdout.trim() === '0';
  const added = !exists
    ? run(`git worktree add -b ${quote(branch)} ${quote(path)} ${published ? onPr : origin}`)
    : restart
      ? run(`git worktree add -B ${quote(branch)} ${quote(path)} ${published ? onPr : origin}`)
      : run(`git worktree add ${quote(path)} ${quote(branch)}`);
  if (added.exitCode !== 0) return {...base, ok: false, error: failure(added)};
  return {...base, ok: true, error: null, ...(restart ? {restarted: true} : {})};
}

/** Remove the ticket's worktree. The branch stays: it is the PR's head or already merged. */
export function removeWorktree(run: CapturingRunner, o: Pick<WorktreeOptions, 'ticket' | 'stateDir'>): WorktreeResult {
  const branch = ticketBranch(o.ticket);
  const path = worktreePath(o.stateDir, o.ticket);
  const base = {ticket: o.ticket, branch, path};
  if (!validTicket(o.ticket)) return {...base, ok: false, error: `not a usable ticket id: ${o.ticket}`};
  const removed = run(`git worktree remove --force ${quote(path)}`);
  if (removed.exitCode !== 0) return {...base, ok: false, error: failure(removed)};
  return {...base, ok: true, error: null};
}

/**
 * Rebase the ticket's branch on the current base, in its worktree. A conflict
 * leaves the rebase in progress there, for the worker to resolve and continue;
 * the files that conflict are listed.
 */
export function rebaseOnBase(run: CapturingRunner, o: WorktreeOptions): RebaseResult {
  const branch = ticketBranch(o.ticket);
  const path = worktreePath(o.stateDir, o.ticket);
  const onto = `origin/${o.baseBranch}`;
  const base = {ticket: o.ticket, branch, path, onto};
  if (!validTicket(o.ticket)) return {...base, status: 'error', error: `not a usable ticket id: ${o.ticket}`};
  const git = `git -C ${quote(path)}`;
  const fetched = run(`${git} fetch origin ${quote(o.baseBranch)}`);
  if (fetched.exitCode !== 0) return {...base, status: 'error', error: `fetch failed: ${failure(fetched)}`};
  const before = run(`${git} rev-parse HEAD`).stdout.trim();
  const rebased = run(`${git} rebase ${quote(onto)}`);
  if (rebased.exitCode === 0) {
    // A rewritten branch no longer fast-forwards its remote; the hook refuses -f, so name the push that works.
    const rewritten = run(`${git} rev-parse HEAD`).stdout.trim() !== before;
    return {...base, status: 'clean', next: rewritten ? `git push --force-with-lease origin ${branch}` : null};
  }
  const unmerged = run(`${git} diff --name-only --diff-filter=U`);
  const files = unmerged.exitCode === 0 ? unmerged.stdout.split('\n').map(f => f.trim()).filter(Boolean) : [];
  if (files.length === 0) return {...base, status: 'error', error: failure(rebased)};
  return {...base, status: 'conflict', files};
}

/**
 * A git runner whose `git` calls act on a worktree instead of the main
 * checkout. Other commands (the PR lookups) run as given. Pure.
 */
export function inWorktree(run: CommandRunner, path: string): CommandRunner {
  return cmd => run(cmd.startsWith('git ') ? `git -C ${quote(path)} ${cmd.slice(4)}` : cmd);
}

interface GcLine {
  action: 'removed' | 'kept';
  /** What it is: `worktree <path>`, `branch <name>` or `verify checkout <path>`. */
  what: string;
  /** Why it was kept; null for a removal. */
  why: string | null;
}

export interface GcReport {
  removed: GcLine[];
  kept: GcLine[];
}

interface PrOfBranch {
  state: string;
  head: string;
}

export interface BranchFacts {
  /** The commit the local branch points at. */
  tip: string;
  prs: PrOfBranch[];
  /** The branch is checked out at a worktree that is not the ticket's own. */
  elsewhere: boolean;
  /** The ticket's worktree has uncommitted changes; false when it has none or there is no worktree. */
  dirty: boolean;
}

/** Why a branch and its worktree stay, or null when both may go. Pure. */
export function keepReason(f: BranchFacts): string | null {
  if (f.elsewhere) return 'checked out in another worktree';
  if (f.prs.some(p => p.state === 'OPEN')) return 'an open pull request';
  const merged = f.prs.filter(p => p.state === 'MERGED');
  if (merged.length === 0) return 'no merged pull request';
  if (!merged.some(p => p.head === f.tip)) return 'commits beyond the merged head';
  if (f.dirty) return 'uncommitted changes in its worktree';
  return null;
}

/** Where the ticket worktrees live: beside the state file. Pure. */
export function worktreesDirOf(root: string, statePath: string): string {
  return join(root, ...statePath.split('/').slice(0, -1), 'worktrees');
}

interface Entry {
  path: string;
  branch: string | null;
}

/** The worktrees git lists, with the branch each has checked out. Pure. */
export function parseWorktrees(porcelain: string): Entry[] {
  return porcelain
    .split(/\n\s*\n/)
    .map(block => {
      const lines = block.split('\n').map(l => l.trim());
      const path = lines.find(l => l.startsWith('worktree '))?.slice('worktree '.length);
      const ref = lines.find(l => l.startsWith('branch '))?.slice('branch '.length);
      return path ? {path, branch: ref ? ref.replace(/^refs\/heads\//, '') : null} : null;
    })
    .filter((e): e is Entry => e !== null);
}

function tryRun(run: CommandRunner, cmd: string): string | null {
  try {
    return run(cmd);
  } catch {
    return null;
  }
}

function prsOf(run: CommandRunner, branch: string): PrOfBranch[] | null {
  const out = tryRun(run, `gh pr list --state all --head ${quote(branch)} --json state,headRefOid --limit 50`);
  if (out === null) return null;
  try {
    return (JSON.parse(out) as Array<{state: string; headRefOid: string}>).map(p => ({state: p.state, head: p.headRefOid}));
  } catch {
    return null;
  }
}

export interface TicketGcOptions {
  /** The main checkout, where git is asked to remove worktrees and branches. */
  root: string;
  /** The folder holding the ticket worktrees. */
  worktreesDir: string;
  /** The branch of a worktree a worker is running in: the engine reads that run's facts there, and removes both after it. */
  inUse?: string | undefined;
}

/**
 * Removes the worktree and the local branch of every `feat/` branch whose pull
 * request merged and whose tip is that pull request's head. `only` limits it
 * to one branch, and `mergedHead` stands for the pull request a merge has just
 * made, which the code host may not list yet. Without it the code host's list
 * decides.
 */
export function gcBranches(run: CommandRunner, o: TicketGcOptions, only?: {branch: string; mergedHead?: string}): GcReport {
  const report: GcReport = {removed: [], kept: []};
  const git = `git -C ${quote(o.root)}`;
  const listed = tryRun(run, `${git} worktree list --porcelain`);
  const entries = listed === null ? [] : parseWorktrees(listed);
  const refs = tryRun(run, `${git} for-each-ref --format=${quote('%(refname:short)')} refs/heads/feat/`);
  if (refs === null) return {removed: [], kept: [{action: 'kept', what: 'branches', why: 'git could not list them'}]};
  const branches = refs.split('\n').map(b => b.trim()).filter(Boolean).filter(b => !only || b === only.branch);
  for (const branch of branches) {
    const holder = entries.find(e => e.branch === branch);
    const own = holder !== undefined && holder.path.startsWith(`${o.worktreesDir}/`);
    const keep = (why: string) => report.kept.push({action: 'kept', what: `branch ${branch}`, why});
    const tip = tryRun(run, `${git} rev-parse ${quote(`refs/heads/${branch}`)}`)?.trim();
    if (!tip) {
      keep('its tip could not be read');
      continue;
    }
    if (branch === o.inUse) {
      keep('a worker is running in its worktree');
      continue;
    }
    let prs = prsOf(run, branch);
    if (only?.mergedHead && branch === only.branch) prs = [...(prs ?? []).filter(p => p.state !== 'OPEN'), {state: 'MERGED', head: only.mergedHead}];
    if (prs === null) {
      keep('its pull requests could not be read');
      continue;
    }
    let dirty = false;
    if (own) {
      const status = tryRun(run, `git -C ${quote(holder.path)} status --porcelain`);
      dirty = status === null || status.trim() !== '';
    }
    const why = keepReason({tip, prs, elsewhere: holder !== undefined && !own, dirty});
    if (why) {
      keep(why);
      continue;
    }
    if (own) {
      tryRun(run, `${git} worktree remove --force ${quote(holder.path)}`);
      report.removed.push({action: 'removed', what: `worktree ${holder.path}`, why: null});
    }
    if (tryRun(run, `${git} branch -D ${quote(branch)}`) === null) keep('git could not delete it');
    else report.removed.push({action: 'removed', what: `branch ${branch}`, why: null});
  }
  return report;
}

export function mergeReports(...parts: GcReport[]): GcReport {
  return {removed: parts.flatMap(p => p.removed), kept: parts.flatMap(p => p.kept)};
}

/** One line per thing removed or kept. Pure. */
export function renderGc(r: GcReport): string {
  const lines = [...r.removed.map(l => `removed ${l.what}`), ...r.kept.map(l => `kept ${l.what}: ${l.why}`)];
  return lines.length === 0 ? 'nothing to remove' : lines.join('\n');
}

/** Folders whose lockfiles belong to something the project ships or tests with, not to the project's own build. */
const NOT_THE_PROJECTS = new Set(['starters', 'starter', 'templates', 'template', 'fixtures', 'fixture', 'testdata', 'node_modules', 'vendor']);

export interface LockfileInstall {
  /** The lockfile's path from the root of the worktree. */
  file: string;
  /** The folder the install runs in, from the root of the worktree. */
  dir: string;
  command: string;
}

/** The project's own lockfiles among the tracked files, each with the frozen install `table` (verify's) names for it. Pure. */
export function projectLockfiles(tracked: string[], table: readonly {file: string; command: string}[]): LockfileInstall[] {
  const found: LockfileInstall[] = [];
  for (const file of tracked) {
    const parts = file.split('/');
    const install = table.find(l => l.file === parts[parts.length - 1]);
    if (!install || parts.slice(0, -1).some(p => NOT_THE_PROJECTS.has(p.toLowerCase()))) continue;
    found.push({file, dir: parts.length === 1 ? '.' : parts.slice(0, -1).join('/'), command: install.command});
  }
  return found;
}

/** The installs whose lockfile differs from the one last installed (`installed`, by path); a lockfile that cannot be read counts as changed. */
export function changedInstalls(locks: LockfileInstall[], installed: Record<string, string>, hashOf: (file: string) => string | null): (LockfileInstall & {hash: string})[] {
  const changed: (LockfileInstall & {hash: string})[] = [];
  for (const l of locks) {
    const hash = hashOf(l.file) ?? '';
    if (hash === '' || installed[l.file] !== hash) changed.push({...l, hash});
  }
  return changed;
}

export function fileHash(path: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
}

/** Beside the worktree's git data, so it goes with the worktree and is never committed. */
export function installRecordFile(gitDir: string): string {
  return join(gitDir, 'forger-installed.json');
}

export function readInstalled(file: string): Record<string, string> {
  try {
    if (!existsSync(file)) return {};
    const data = JSON.parse(readFileSync(file, 'utf-8')) as unknown;
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function writeInstalled(file: string, installed: Record<string, string>): void {
  writeFileSync(file, `${JSON.stringify(installed, null, 2)}\n`);
}

/** The install command as a shell line run from the worktree's root. */
export function installLine(i: LockfileInstall): string {
  return i.dir === '.' ? i.command : `cd ${quote(i.dir)} && ${i.command}`;
}
