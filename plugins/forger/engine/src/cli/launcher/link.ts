/**
 * Putting a link to the `forger` launcher in a folder on the path, and taking
 * it out. The decisions are pure; only `inspect` and the two writers touch the
 * file system.
 */

import {existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, symlinkSync, unlinkSync} from 'fs';
import {basename, delimiter, dirname, join, resolve} from 'path';

export type Occupant = {kind: 'none'} | {kind: 'launcher'; target: string} | {kind: 'other'; what: string};

export type LinkPlan = {action: 'create' | 'update' | 'unchanged'} | {action: 'refuse'; why: string};

/** A file is a forger launcher when it is named `forger` and sits beside the engine's entry point. */
export function isLauncherFile(path: string): boolean {
  try {
    const real = realpathSync(path);
    return basename(real) === 'forger' && existsSync(join(dirname(real), 'work.ts'));
  } catch {
    return false;
  }
}

/** What is at `path`, named for the refusal when it is not ours. */
export function inspect(path: string): Occupant {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return {kind: 'none'};
  }
  if (stat.isSymbolicLink()) {
    if (isLauncherFile(path)) return {kind: 'launcher', target: resolve(dirname(path), readlinkSync(path))};
    return {kind: 'other', what: `a link to ${readlinkSync(path)}, which is not a forger launcher`};
  }
  return {kind: 'other', what: stat.isDirectory() ? 'a folder' : 'a file that is not a link'};
}

export function planLink(at: Occupant, launcher: string): LinkPlan {
  if (at.kind === 'none') return {action: 'create'};
  if (at.kind === 'launcher') return {action: at.target === launcher ? 'unchanged' : 'update'};
  return {action: 'refuse', why: `it is ${at.what}`};
}

export function planUnlink(at: Occupant): {action: 'remove' | 'absent'} | {action: 'refuse'; why: string} {
  if (at.kind === 'none') return {action: 'absent'};
  if (at.kind === 'launcher') return {action: 'remove'};
  return {action: 'refuse', why: `it is ${at.what}`};
}

export function onPath(dir: string, path: string | undefined): boolean {
  const want = resolve(dir);
  return (path ?? '').split(delimiter).some(p => p !== '' && resolve(p) === want);
}

/** The line to add to a shell profile; the command never edits one. */
export function pathLine(dir: string): string {
  return `export PATH="${resolve(dir)}:$PATH"`;
}

/** True when some folder on the path holds an executable `forger`. */
export function launcherOnPath(path: string | undefined): boolean {
  return (path ?? '').split(delimiter).some(p => p !== '' && existsSync(join(p, 'forger')));
}

export function writeLink(link: string, launcher: string): void {
  mkdirSync(dirname(link), {recursive: true});
  if (inspect(link).kind === 'launcher') unlinkSync(link);
  symlinkSync(launcher, link);
}

export function removeLink(link: string): void {
  unlinkSync(link);
}
