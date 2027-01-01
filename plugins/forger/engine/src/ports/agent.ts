/**
 * The agent spawn as the loop sees it. The loop is written against
 * `AgentRunner`; each harness that can run a worker is an adapter that
 * implements it (see adapters/), and the CLI hands one in.
 */

import type {Tier} from '../config';

/** A file a run that leaves the host gives back: its text, or why it could not be read. */
export type ReturnedFile = {text: string} | {error: string};

/** A file to take out of a sandbox before its workspace is gone; nothing else of the sandbox is read. */
export interface ReturnRequest {
  /** The absolute path in the sandbox, with no white space in it. */
  path: string;
  maxBytes: number;
}

export interface SupervisedResult {
  exitCode: number;
  /** The signal that ended the worker, or null if it exited on its own. */
  signal: string | null;
  output: string;
  timedOut: boolean;
  /** Set when the engine stopped the worker for passing its spend limit. */
  overSpend?: {limitUsd: number; spentUsd: number} | null | undefined;
  /** Why the prompt did not reach the worker's stdin; null or absent when it did. */
  inputError?: string | null;
  /** The files asked for with `returns`, by path; a path that is missing here was not read. */
  returned?: Record<string, ReturnedFile> | undefined;
}

export interface AgentResult extends SupervisedResult {
  /**
   * The worker's own words apart from the harness's event stream: the harness's plain text when it
   * has a text reader, else the output itself. Absent from a runner that does not set it.
   */
  reply?: string;
  /** What the harness's output says this run spent; null or absent when it says nothing. */
  spentUsd?: number | null;
  /** The harness's own error read from its output; null or absent when it printed none. */
  harnessError?: string | null;
}

export interface AgentRunOptions {
  prompt: string;
  sessionId: string;
  /** The role and budget chosen for the ticket. */
  tier: Tier;
  /** The model id the tier's role maps to, for harnesses that take one. */
  model: string;
  /** The worker command to run, without the leading slash (`forger:auto-ticket`). */
  workerCommand: string;
  cwd: string;
  /** Added to the worker's environment: the engine names the worker's role and ticket there, for its hook. */
  env?: Record<string, string> | undefined;
  timeoutMinutes: number;
  killGraceSeconds: number;
  /** Ends the worker's process group (SIGTERM, then SIGKILL after the grace) when aborted, as the loop does on HALT. */
  abort?: AbortSignal | undefined;
  /** Called with the worker's pid once it has started, so the run can be found if the engine goes. */
  onStart?: ((pid: number) => void) | undefined;
  /** The run only reads: a sandbox gives it a GitHub token that cannot push or write. */
  readOnly?: boolean | undefined;
  /** The session may read its working folder and nothing else: no command, no write. Only a harness with `noWrite` can start one. */
  noWrite?: boolean | undefined;
  /** A ref of origin (`pull/<n>/head`) the sandbox checks out instead of the ticket branch. */
  ref?: string | undefined;
  /** Files the sandbox returns when the run ends; only for a sandbox that has an `inside`. */
  returns?: ReturnRequest[] | undefined;
  /** The engine's plugin root; a harness that loads a plugin for one session loads this one, so the worker's commands are the engine's own. */
  pluginRoot?: string | undefined;
}

/**
 * Whether the engine can stop a worker for passing its budget: `harness` when the harness caps it
 * itself, `engine` when the engine reads the reported spend, `none` when neither can, `partial` when
 * only some of the models asked about are covered.
 */
export type SpendLimit = 'harness' | 'engine' | 'none' | 'partial';

/** Runs one worker iteration to completion or to its deadline. */
export interface AgentRunner {
  run(opts: AgentRunOptions): Promise<AgentResult>;
  /** The spend limit that holds for a run on each of `models`; absent when the runner cannot say. */
  spendLimit?(models: string[]): SpendLimit;
  /** The harness's id, for the log line that says it has no spend limit. */
  harnessId?: string;
}
