/**
 * The lockfile rule: a version moves for a reason. A change to a lockfile is a
 * finding unless the branch's ticket is a dependency ticket or the pull request
 * body says why. Pure.
 */

import type {Finding} from '../waivers';

export const LOCKFILE_OPINION = 'safety.lockfile-change';
export const DEPENDENCIES_LABEL = 'dependencies';

const LOCKFILES = new Set(['bun.lock', 'bun.lockb', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'deno.lock', 'Cargo.lock', 'go.sum', 'poetry.lock', 'uv.lock', 'pdm.lock', 'Pipfile.lock', 'Gemfile.lock', 'composer.lock']);

export function lockfilesIn(paths: string[]): string[] {
  return paths.filter(p => LOCKFILES.has(p.slice(p.lastIndexOf('/') + 1)));
}

/** A `Lockfile:` line with nothing after it gives no reason. */
export function saysWhy(body: string): boolean {
  return /^Lockfile:[ \t]*\S/m.test(body);
}

export interface LockfileReason {
  /** The labels of the branch's ticket; empty when there is no ticket or it cannot be read. */
  labels: string[];
  /** The pull request's body; empty when there is none yet. */
  body: string;
}

export function checkLockfiles(lockfiles: string[], reason: LockfileReason): Finding[] {
  if (reason.labels.includes(DEPENDENCIES_LABEL) || saysWhy(reason.body)) return [];
  return lockfiles.map(file => ({
    file,
    line: 1,
    rule: 'lockfile-without-reason',
    opinion: LOCKFILE_OPINION,
    detail: `the lockfile changed with no reason: label the ticket \`${DEPENDENCIES_LABEL}\`, or add a line to the pull request body that starts with \`Lockfile:\` and says why`,
  }));
}
