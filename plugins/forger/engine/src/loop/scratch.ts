/**
 * The disposable checkouts `verify` and `critique` make, under the state
 * directory and not the system temp folder: on a machine whose temp folder is a
 * small quota-bound tmpfs, an install in the checkout fills it for everything
 * else the user runs.
 */

import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync} from 'fs';
import {join} from 'path';

import type {CommandRunner} from '../ports';
import {quote, type GcReport} from './worktree';

const SPACE_CODES = new Set(['ENOSPC', 'EDQUOT']);
const SPACE_TEXT = /\b(ENOSPC|EDQUOT)\b|no space left on device|disk quota exceeded/i;

/** Whether an error says the disk or the quota is full, by its code or its text. Pure. */
export function isOutOfSpace(e: unknown): boolean {
  const code = (e as {code?: unknown} | null)?.code;
  if (typeof code === 'string' && SPACE_CODES.has(code)) return true;
  const message = e instanceof Error ? e.message : String(e);
  return SPACE_TEXT.test(message);
}

/** A byte count a person reads. Pure. */
export function formatBytes(n: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(1)} ${units[i]}`;
}

/** What an out-of-space failure says: the folder, the space left there, and the cause. Pure. */
export function outOfSpaceMessage(dir: string, free: number | null, cause: string): string {
  const left = free === null ? 'free space unknown' : `${formatBytes(free)} free`;
  return `out of space in ${dir} (${left}): ${cause}`;
}

/** The bytes an unprivileged user may still write where `dir` lives; null when it cannot be read. */
export function freeBytes(dir: string): number | null {
  try {
    const s = statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

/** A fresh folder under `root`, which is created when missing. */
export function makeScratch(root: string, prefix: string): string {
  mkdirSync(root, {recursive: true});
  return mkdtempSync(join(root, prefix));
}

/** Removes a scratch folder and whatever an aborted run left in it. */
export function removeScratch(dir: string): void {
  rmSync(dir, {recursive: true, force: true});
}

/** The file naming the process that owns a checkout, beside it so the checkout itself stays a clean tree. */
function ownerFile(dir: string): string {
  return `${dir}.pid`;
}

/** Records this process as the owner of a checkout, so `gc` can tell a live verify from a dead one. */
export function markCheckout(dir: string, pid: number = process.pid): void {
  writeFileSync(ownerFile(dir), String(pid));
}

export function unmarkCheckout(dir: string): void {
  rmSync(ownerFile(dir), {force: true});
}

/** The pid that owns a checkout; null when no marker is there or it holds no number. */
function checkoutOwner(dir: string): number | null {
  try {
    const n = parseInt(readFileSync(ownerFile(dir), 'utf8').trim(), 10);
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** Whether git lists `dir` as one of its worktrees. Pure. */
function listedWorktree(porcelain: string, dir: string): boolean {
  return porcelain.split('\n').some(l => l.trim() === `worktree ${dir}`);
}

/**
 * Removes a checkout and its folder. Git is asked to remove it only when it
 * lists it, so a checkout it no longer knows goes as a folder with no error;
 * entries left behind are then pruned.
 */
export function dropCheckout(run: CommandRunner, dir: string): void {
  let known = false;
  try {
    known = listedWorktree(run('git worktree list --porcelain'), dir);
  } catch {
    // Unreadable is treated as unlisted: the folder goes either way.
  }
  if (known) {
    try {
      run(`git worktree remove --force ${quote(dir)}`);
    } catch {
      // The folder is removed below and the entry pruned.
    }
  }
  removeScratch(dir);
  try {
    run('git worktree prune');
  } catch {
    // A stale entry is pruned by git itself later; it holds no space.
  }
}

export interface VerifyGcIo {
  isAlive: (pid: number) => boolean;
}

/** Removes every verify checkout under `tmpDir` whose verify process is not alive. */
export function gcVerifyCheckouts(run: CommandRunner, tmpDir: string, io: VerifyGcIo): GcReport {
  const report: GcReport = {removed: [], kept: []};
  if (!existsSync(tmpDir)) return report;
  for (const name of readdirSync(tmpDir)) {
    const dir = join(tmpDir, name);
    if (!/^verify-\d+-[^.]+$/.test(name) || !statSync(dir).isDirectory()) continue;
    const owner = checkoutOwner(dir);
    if (owner !== null && io.isAlive(owner)) {
      report.kept.push({action: 'kept', what: `verify checkout ${dir}`, why: `its verify is running (process ${owner})`});
      continue;
    }
    dropCheckout(run, dir);
    for (const f of [ownerFile(dir), `${dir}.commands.jsonl`]) rmSync(f, {force: true});
    report.removed.push({action: 'removed', what: `verify checkout ${dir}`, why: null});
  }
  return report;
}

/** The process exists; a permission error means it exists under another user. */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as {code?: string}).code === 'EPERM';
  }
}
