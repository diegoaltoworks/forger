/** The workspace half of a sandbox, as a git worktree: what the `host` sandbox does and the runner defaults to. */

import {dirname} from 'path';

import type {CapturingRunner, Sandbox} from '../ports';
import {finishWorktree, keepUncommittedWork} from './parallel';
import {createWorktree, failure, gcBranches, ticketBranch, worktreePath, type WorktreeOptions} from './worktree';

/** A worker's merge leaves its branch, which is checked out until its worktree is gone. */
function removeMergedBranch(git: CapturingRunner, o: Pick<WorktreeOptions, 'ticket' | 'stateDir'>): void {
  const run = (cmd: string): string => {
    const r = git(cmd);
    if (r.exitCode !== 0) throw new Error(failure(r));
    return r.stdout;
  };
  gcBranches(run, {root: o.stateDir, worktreesDir: dirname(worktreePath(o.stateDir, o.ticket))}, {branch: ticketBranch(o.ticket)});
}

export type WorkspaceSandbox = Pick<Sandbox, 'prepare' | 'cleanup' | 'keep' | 'inside'> & Partial<Pick<Sandbox, 'start'>>;

export function worktreeWorkspace(git: CapturingRunner): WorkspaceSandbox {
  return {
    prepare(request) {
      const made = createWorktree(git, request);
      if (!made.ok) return {ok: false, ticket: request.ticket, error: made.error ?? 'worktree failed', ...(made.unreachable ? {unreachable: true} : {})};
      return {ok: true, ticket: request.ticket, path: worktreePath(request.stateDir, request.ticket), ...(made.reused ? {reused: true} : {}), ...(made.restarted ? {restarted: true} : {})};
    },
    keep(request) {
      return keepUncommittedWork(git, request);
    },
    cleanup(request, dropBranch) {
      const failed = finishWorktree(git, request, dropBranch);
      if (failed === null && !dropBranch) removeMergedBranch(git, request);
      return failed;
    },
  };
}
