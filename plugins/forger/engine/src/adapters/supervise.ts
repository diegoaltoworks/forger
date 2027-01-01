/**
 * Runs one worker process under a hard deadline. The worker is spawned as the
 * leader of its own process group so a timeout can end everything it started:
 * SIGTERM to the group, then SIGKILL to the group after a grace period, or as
 * soon as the worker itself has exited. An abort ends it the same way. A
 * grandchild that ignores SIGTERM and holds the output pipes would otherwise
 * keep the run alive indefinitely, so the run resolves on the worker's `exit`,
 * waiting only a short drain for `close`, never on `close` alone.
 *
 * The input is written to a file, synchronously, and the file is the worker's
 * stdin. A pipe is fed by the event loop, and the runner blocks the loop with
 * synchronous git and gh calls while it starts the next worker: long enough
 * for a worker that waits a few seconds for its prompt to give up on it.
 *
 * This is a side-effect boundary; it is tested against real fake workers.
 */

import {spawn} from 'child_process';
import {closeSync, mkdtempSync, openSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {withoutQuietTestEnv} from '../loop';
import type {SupervisedResult} from '../ports';

export interface SupervisedOptions {
  command: string;
  args: string[];
  cwd: string;
  /** Added to the base environment. */
  env?: Record<string, string> | undefined;
  /** The environment the worker starts from; the engine's own when absent. */
  baseEnv?: Record<string, string>;
  input: string;
  timeoutMs: number;
  /** Time between SIGTERM and SIGKILL to the group once the deadline passes. */
  graceMs: number;
  /** How long to wait for the output pipes to close after the worker exits. */
  drainMs?: number;
  /** Stop the worker once the spend read from its output passes this limit. */
  spendLimitUsd?: number | undefined;
  spentUsd?: ((output: string) => number | null) | undefined;
  /** Ends the group like a deadline does, without marking the run timed out. */
  abort?: AbortSignal | undefined;
  /** Called with the worker's pid once it has started. */
  onStart?: ((pid: number) => void) | undefined;
  /** Where the input file is written; the system temp directory by default. */
  inputDir?: string;
  /** The wall clock the time limit reads; handed in so a test needs no real suspend. */
  now?: () => number;
  /** How often the time limit is checked. A gap between two checks of more than twice this is a suspend. */
  checkMs?: number;
  /** Called with the length of each suspend taken off the time limit. */
  onSuspend?: ((ms: number) => void) | undefined;
}

const DEFAULT_DRAIN_MS = 2000;
const DEFAULT_CHECK_MS = 5000;

function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // ESRCH: the group is already empty.
  }
}

export function runSupervised(opts: SupervisedOptions): Promise<SupervisedResult> {
  const {command, args, cwd, input, timeoutMs, graceMs} = opts;
  const drainMs = opts.drainMs ?? DEFAULT_DRAIN_MS;

  let stdin: number;
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(opts.inputDir ?? tmpdir(), 'forger-input-'));
    const file = join(dir, 'input');
    writeFileSync(file, input);
    stdin = openSync(file, 'r');
  } catch (e) {
    if (dir) rmSync(dir, {recursive: true, force: true});
    const inputError = `the prompt could not be written: ${(e as Error).message}`;
    return Promise.resolve({exitCode: 1, signal: null, output: `Error: ${inputError}\n`, timedOut: false, inputError});
  }
  const inputDir = dir;

  return new Promise(resolve => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {cwd, env: {...withoutQuietTestEnv(opts.baseEnv ?? process.env), ...(opts.env ?? {})}, stdio: [stdin, 'pipe', 'pipe'], detached: true});
    } finally {
      // The worker holds its own descriptor to the file now.
      closeSync(stdin);
      rmSync(inputDir, {recursive: true, force: true});
    }
    const pid = child.pid;
    if (pid) opts.onStart?.(pid);

    let output = '';
    let timedOut = false;
    let overSpend: SupervisedResult['overSpend'] = null;
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: SupervisedResult): void => {
      if (settled) return;
      settled = true;
      // An abort or a spend stop can arrive after the worker's exit, during the drain.
      if (stopped()) signalGroup(pid, 'SIGKILL');
      clearInterval(deadline);
      clearTimeout(killTimer);
      opts.abort?.removeEventListener('abort', onAbort);
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve(result);
    };

    const stopped = (): boolean => timedOut || overSpend !== null || Boolean(opts.abort?.aborted);

    const kill = (): void => {
      output += `\nforger: grace period of ${Math.round(graceMs / 1000)}s over; ending the worker's process group (SIGKILL)\n`;
      signalGroup(pid, 'SIGKILL');
    };
    // The limit counts time awake: a wall-clock jump past the check interval is
    // a suspended machine, and its length is not charged to the run.
    const now = opts.now ?? Date.now;
    const checkMs = opts.checkMs ?? Math.min(DEFAULT_CHECK_MS, timeoutMs);
    let last = now();
    let awakeMs = 0;
    const deadline = setInterval(() => {
      const at = now();
      let gap = at - last;
      last = at;
      if (gap > checkMs * 2) {
        output += `\nforger: the machine was suspended for ${Math.round(gap / 1000)}s; not counted against the time limit\n`;
        opts.onSuspend?.(gap);
        gap = checkMs;
      }
      awakeMs += gap;
      if (awakeMs < timeoutMs) return;
      clearInterval(deadline);
      timedOut = true;
      output += `\nforger: deadline reached; signalled the worker (SIGTERM), ${Math.round(graceMs / 1000)}s grace period starts\n`;
      signalGroup(pid, 'SIGTERM');
      killTimer = setTimeout(kill, graceMs);
    }, checkMs);

    const onAbort = (): void => {
      signalGroup(pid, 'SIGTERM');
      killTimer ??= setTimeout(() => signalGroup(pid, 'SIGKILL'), graceMs);
    };
    if (opts.abort?.aborted) onAbort();
    else opts.abort?.addEventListener('abort', onAbort, {once: true});

    const watchSpend = (): void => {
      if (overSpend || opts.spendLimitUsd === undefined || !opts.spentUsd) return;
      const spent = opts.spentUsd(output);
      if (spent === null || spent <= opts.spendLimitUsd) return;
      overSpend = {limitUsd: opts.spendLimitUsd, spentUsd: spent};
      output += `\nforger: spend limit $${opts.spendLimitUsd} passed (reported $${spent}); worker stopped\n`;
      onAbort();
    };
    child.stdout?.on('data', (data: Buffer) => {
      output += data.toString();
      watchSpend();
    });
    child.stderr?.on('data', (data: Buffer) => {
      output += data.toString();
      watchSpend();
    });

    child.on('exit', (code, signal) => {
      clearInterval(deadline);
      clearTimeout(killTimer);
      // The leader is gone; anything left in its group after it was told to stop
      // is a straggler, and nothing would signal it once this run resolves.
      if (stopped()) signalGroup(pid, 'SIGKILL');
      const result = (): SupervisedResult => ({
        exitCode: code ?? 1,
        signal: signal ?? null,
        output,
        timedOut,
        overSpend,
        inputError: null,
      });
      const drain = setTimeout(() => finish(result()), drainMs);
      child.on('close', () => {
        clearTimeout(drain);
        finish(result());
      });
    });

    child.on('error', err => {
      finish({exitCode: 1, signal: null, output: `Error: ${err.message}\n${output}`, timedOut, inputError: `not started: ${err.message}`});
    });
  });
}
