/**
 * Where a worker runs and under what limits. The `Harness` decides what command
 * runs; a `Sandbox` prepares the workspace, starts the command in it, ends it
 * and cleans up. The runner and the verifier start workers only through it.
 */

import type {ReturnRequest, SupervisedResult} from './agent';

interface WorkspaceRequest {
  ticket: string;
  baseBranch: string;
  /** The folder beside the engine's state where workspaces live. */
  stateDir: string;
}

type Workspace = {ok: true; ticket: string; path: string; reused?: boolean; restarted?: boolean} | {ok: false; ticket: string; error: string; unreachable?: boolean};

export interface SandboxStart {
  command: string;
  args: string[];
  /** The workspace path the command runs in. */
  cwd: string;
  /** Added to the inherited environment. */
  env?: Record<string, string> | undefined;
  input: string;
  timeoutMs: number;
  /** Time between the stop signal and the kill once the deadline passes. */
  graceMs: number;
  spendLimitUsd?: number | undefined;
  spentUsd?: ((output: string) => number | null) | undefined;
  /** Ends the worker like a deadline does, without marking the run timed out. */
  abort?: AbortSignal | undefined;
  /** Called with the worker's pid once it has started. */
  onStart?: ((pid: number) => void) | undefined;
  /** The run only reads: a sandbox that leaves the host gives it a GitHub token that cannot push or write. */
  readOnly?: boolean | undefined;
  /** A ref of origin to check out instead of the ticket branch. */
  ref?: string | undefined;
  /** Files to take out before the workspace is removed, for a sandbox that leaves the host. */
  returns?: ReturnRequest[] | undefined;
}

interface RunningWorker {
  result: Promise<SupervisedResult>;
  /** Ends the worker and everything it started. */
  end(): void;
}

/** The paths a run sees in a sandbox that leaves the host, where the engine's own paths do not exist. */
export interface SandboxInside {
  /** The root of the repository. */
  root: string;
  /** A folder the run can write to, outside the tree git tracks, for the files it returns. */
  files: string;
}

export interface Sandbox {
  id: string;
  /** Absent when a run sees the host's own files. */
  inside?: SandboxInside | undefined;
  /** Where a worker started here finds the engine's plugin, when that is not the engine's own path (a container's copy). */
  pluginRoot?: string | undefined;
  prepare(request: WorkspaceRequest): Workspace;
  start(spec: SandboxStart): RunningWorker;
  /** Commits what the run left uncommitted in the workspace to the ticket's branch, locally; a sandbox with no such workspace leaves it out. `error` set means the workspace must stay. */
  keep?(request: WorkspaceRequest): {kept: boolean; error: string | null};
  /** Removes the workspace; `dropBranch` also drops the ticket's branch. Returns why it failed, or null. */
  cleanup(request: WorkspaceRequest, dropBranch: boolean): string | null;
}
