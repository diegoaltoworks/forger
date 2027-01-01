/**
 * Watches a run's ticket branch while the worker works: when it was first
 * pushed, and when the checks of its newest head concluded. The push is read
 * from the remote-tracking ref `git push` writes, so only the wait for checks
 * calls the code host.
 */

import type {CommandRunner} from '../../ports';
import {ciConfigured, parsePr, PR_FIELDS} from '../pr-checks';
import {withoutVerifyStatus} from '../verify-status';
import {ticketBranch, validTicket} from '../worktree';
import {readMarks} from './marks';
import {splitPhases, type Phases} from './split';

export interface PhaseClock {
  /** Epoch milliseconds. */
  now(): number;
  /** Calls `tick` repeatedly until the returned stop is called. */
  every(ms: number, tick: () => void): () => void;
}

export const SYSTEM_CLOCK: PhaseClock = {
  now: () => Date.now(),
  every: (ms, tick) => {
    const timer = setInterval(tick, ms);
    return () => clearInterval(timer);
  },
};

const PHASE_POLL_MS = 20_000;

export interface PhaseWatch {
  stop(): void;
  /** Looks once more and splits the run from `start` to `end`. */
  finish(start: number, end: number): Phases;
}

export function watchPhases(run: CommandRunner, opts: {ticket: string | null; baseBranch: string; requiredChecks?: readonly string[]; outputDir: string; iteration: number}, clock: PhaseClock): PhaseWatch {
  const branch = opts.ticket !== null && validTicket(opts.ticket) ? ticketBranch(opts.ticket) : null;
  const attempt = <T>(read: () => T): T | null => {
    try {
      return read();
    } catch {
      return null;
    }
  };
  const tip = () => (branch === null ? '' : attempt(() => run(`git rev-parse --verify --quiet refs/remotes/origin/${branch}`).trim()) ?? '');
  /** The checks of `head`; null while no pull request at that head can be read. */
  const checksOf = (head: string) =>
    attempt(() => {
      // No pull request yet is the usual answer early in a run, and not worth a line in the engine's output.
      const view = JSON.parse(run(`gh pr view ${branch} --json ${PR_FIELDS} 2>/dev/null`)) as {statusCheckRollup?: unknown};
      const pr = parsePr(JSON.stringify({...view, statusCheckRollup: withoutVerifyStatus(view.statusCheckRollup)}), ciConfigured(run, opts.baseBranch), opts.requiredChecks);
      return pr?.head === head ? pr.checks : null;
    });

  let head = tip();
  let pushed: number | null = null;
  let checked: number | null = null;
  let waiting = false;
  const look = () => {
    const now = tip();
    // A merge deletes the branch; the last head seen stays the run's.
    if (now !== '' && now !== head) {
      head = now;
      pushed ??= clock.now();
      checked = null;
      waiting = true;
    }
    const checks = waiting ? checksOf(head) : null;
    if (checks === null || checks === 'pending') return;
    // A repository without CI has no checks to wait for.
    if (checks !== 'none') checked = clock.now();
    waiting = false;
  };
  const stop = clock.every(PHASE_POLL_MS, look);

  return {
    stop,
    finish(start, end) {
      stop();
      look();
      return splitPhases({start, end, pushed, checked, ...readMarks(opts.outputDir, opts.iteration)});
    },
  };
}
