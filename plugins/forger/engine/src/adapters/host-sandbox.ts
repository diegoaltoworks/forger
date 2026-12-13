/**
 * The `host` sandbox: a git worktree, the worker as its own process group on
 * this machine, and the timeout. The worker starts from a built environment,
 * not the engine's: a worker steered by text it reads must not find the
 * engine's other credentials in its reach.
 */

import type {CapturingRunner, Sandbox} from '../ports';
import {worktreeWorkspace} from '../loop';
import {workerEnvironment, type WorkerAllowance} from './credentials';
import {CREDENTIAL_VARIABLES, FORGER_PREFIX, HOST_VARIABLES} from './docker-plan';
import {runSupervised} from './supervise';

export const DEFAULT_ALLOWANCE: WorkerAllowance = {names: [...HOST_VARIABLES, ...CREDENTIAL_VARIABLES], prefix: FORGER_PREFIX, deny: ['FORGER_APP_ID', 'FORGER_APP_PRIVATE_KEY']};

export function hostSandbox(git: CapturingRunner, allow: WorkerAllowance = DEFAULT_ALLOWANCE, env: Record<string, string | undefined> = process.env): Sandbox {
  return {
    id: 'host',
    ...worktreeWorkspace(git),
    start(spec) {
      const own = new AbortController();
      const abort = spec.abort ? AbortSignal.any([spec.abort, own.signal]) : own.signal;
      return {result: runSupervised({...spec, baseEnv: workerEnvironment(env, allow), abort}), end: () => own.abort()};
    },
  };
}
