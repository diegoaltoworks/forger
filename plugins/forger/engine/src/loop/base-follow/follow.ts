/**
 * Brings the main checkout up to `origin/<base>`, by fast-forward only. A merge
 * can come from anywhere, and a checkout left behind it still reads the merged
 * ticket as work to do.
 */

import type {CommandRunner} from '../../ports';
import {quote} from '../../tracker';

export type Followed =
  | {kind: 'current' | 'moved'}
  /** `landed` are the tickets the remote base marks completed, which the checkout cannot show. */
  | {kind: 'stuck'; reason: string; landed: string[]};

/** The ids a backlog file marks completed; none for text that is no backlog. Pure. */
export function completedIn(backlogJson: string): string[] {
  try {
    const features = (JSON.parse(backlogJson) as {features?: Record<string, {status?: unknown} | null>}).features ?? {};
    return Object.entries(features)
      .filter(([, ticket]) => ticket?.status === 'completed')
      .map(([id]) => id);
  } catch {
    return [];
  }
}

function landedOn(run: CommandRunner, remote: string, backlogPath: string | null): string[] {
  if (backlogPath === null) return [];
  try {
    return completedIn(run(`git show ${quote(`${remote}:./${backlogPath}`)}`));
  } catch {
    return [];
  }
}

const firstLine = (e: unknown): string => (e as Error).message.trim().split('\n')[0] ?? '';

/**
 * `backlogPath` is the backlog file, relative to the checkout; null when the tickets are not read from a file.
 * A checkout on another branch is never moved. `--no-autostash` keeps the owner's git config from setting
 * uncommitted work aside, so git refuses a fast-forward that would touch it.
 */
export function followBase(run: CommandRunner, base: string, backlogPath: string | null, warn: (message: string) => void): Followed {
  const remote = `origin/${base}`;
  try {
    run(`git fetch --quiet origin ${quote(base)}`);
  } catch (e) {
    warn(`${base} could not be fetched, so a merge made since the last fetch is not seen: ${firstLine(e)}`);
  }
  const stuck = (reason: string): Followed => {
    warn(`the checkout was not brought up to ${remote}: ${reason}`);
    return {kind: 'stuck', reason, landed: landedOn(run, remote, backlogPath)};
  };
  // The real runner answers '' for a command that failed, so whether the checkout moved is read back from git.
  const behind = (): boolean => Number(run(`git rev-list --count HEAD..${quote(remote)}`).trim()) > 0;
  try {
    if (!behind()) return {kind: 'current'};
    const branch = run('git branch --show-current').trim();
    if (branch !== base) return stuck(`it is on "${branch || 'detached'}", not ${base}`);
    run(`git merge --ff-only --no-autostash ${quote(remote)}`);
    return behind() ? stuck('git refused the fast-forward, because of local commits or uncommitted work in its way') : {kind: 'moved'};
  } catch (e) {
    return stuck(firstLine(e));
  }
}
