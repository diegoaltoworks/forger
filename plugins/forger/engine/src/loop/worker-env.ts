/**
 * What the engine tells a worker's process about itself, through its
 * environment. The harness hook reads it: a call made with the worker role is
 * held to the worker's policy, and its refusals are recorded against the
 * ticket and iteration. Pure.
 */

import {basename} from 'path';

export const WORKER_ROLE_VAR = 'FORGER_ROLE';
export const WORKER_TICKET_VAR = 'FORGER_TICKET';
export const WORKER_ITERATION_VAR = 'FORGER_ITERATION';

/** When the engine will signal the worker, as an ISO time; the grace period follows before the kill. */
const WORKER_DEADLINE_VAR = 'FORGER_DEADLINE';

/** The worktree the engine started the worker in; unset when the worker runs in the loop's checkout. */
export const WORKER_WORKTREE_VAR = 'FORGER_WORKTREE';

/** The plugin's root, which the gates setup writes name instead of a machine path. */
export const PLUGIN_ROOT_VAR = 'FORGER_PLUGIN_ROOT';

/** The folder of the repository whose loop started the worker, so an operator can tell loops apart in `ps`. */
const WORKER_REPO_VAR = 'FORGER_REPO';

/** The title `ps` shows for a forger process: the command and the repository folders, never an argument. Pure. */
export function processTitle(command: string, projectRoots: string[]): string {
  return `forger ${command} ${projectRoots.map(r => basename(r)).join(',')}`;
}

export function workerEnv(ticket: string | null, iteration: number, pluginRoot?: string, deadline?: Date, worktree?: string, projectRoot?: string): Record<string, string> {
  return {
    [WORKER_ROLE_VAR]: 'worker',
    [WORKER_TICKET_VAR]: ticket ?? '',
    [WORKER_ITERATION_VAR]: String(iteration),
    ...(deadline ? {[WORKER_DEADLINE_VAR]: deadline.toISOString()} : {}),
    ...(worktree ? {[WORKER_WORKTREE_VAR]: worktree} : {}),
    ...(pluginRoot ? {[PLUGIN_ROOT_VAR]: pluginRoot} : {}),
    ...(projectRoot ? {[WORKER_REPO_VAR]: basename(projectRoot)} : {}),
  };
}

export interface WorkerIdentity {
  ticket: string | null;
  iteration: number;
}

/** The worker this process is, or null when the engine did not start it. */
export function workerIdentity(env: Record<string, string | undefined>): WorkerIdentity | null {
  if (env[WORKER_ROLE_VAR] !== 'worker') return null;
  const n = Number(env[WORKER_ITERATION_VAR]);
  return {ticket: env[WORKER_TICKET_VAR] || null, iteration: Number.isInteger(n) && n >= 0 ? n : 0};
}

/** The worker's own worktree, or null when the engine did not start it in one. */
export function workerWorktree(env: Record<string, string | undefined>): string | null {
  return env[WORKER_WORKTREE_VAR] || null;
}

/**
 * Variables under which a test runner switches to an agent mode that prints
 * failures only. With them set, the log holds no passed test, and no test the
 * verifier cites could check out.
 */
const QUIET_TEST_ENV = ['CLAUDECODE', 'REPL_ID', 'AGENT'];

/** The environment without the quiet test-output switches and without unset entries; every other variable passes through. */
export function withoutQuietTestEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !QUIET_TEST_ENV.includes(k)) out[k] = v;
  return out;
}
