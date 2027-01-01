/**
 * The machine-readable status a supervisor acts on: runner liveness, halt,
 * counters, the current ticket and the next pick. Pure; the runner gathers the
 * inputs.
 */

import type {FreeSlots} from '../backlog';
import type {SpendLimit} from '../ports';
import type {StoredPlan} from '../pipeline';
import {declinedTickets, type DeclineReason} from './decline';
import {currentTicket, type AutomationState} from './state';

export interface StatusInputs {
  state: AutomationState;
  /** Whether a pid is a live process; decides each run's liveness. */
  isAlive: (pid: number) => boolean;
  /** The pid in the lock file, if any. */
  runnerPid: number | null;
  runnerAlive: boolean;
  halted: boolean;
  remaining: number;
  workable: number;
  next: string | null;
  maxStallIterations: number;
  maxConsecutiveFailures: number;
  /** Whether the engine can stop a worker for passing its budget, over the models the config can pick. */
  spendLimit: SpendLimit;
  /** Why worker slots stay empty beside the running ones; null or absent when none does. */
  freeSlots?: FreeSlots | null;
}

interface InFlightStatus {
  ticket: string | null;
  pid: number | null;
  session_id: string;
  started_at: string;
  /** False when the run has no known pid or the pid is gone. */
  alive: boolean;
  /** True when the run's pid is known and gone: nothing holds it, and `orient` closes it out. */
  stale: boolean;
  /** The pipeline plan the run started with; null when none was recorded. */
  plan: StoredPlan | null;
}

export interface StatusReport {
  runner: {pid: number | null; alive: boolean; spendLimit: SpendLimit};
  status: string;
  halted: boolean;
  iteration: number;
  counters: {
    completed: number;
    failed: number;
    consecutive_failures: number;
    max_consecutive_failures: number;
    stall_count: number;
    max_stall_iterations: number;
  };
  current_ticket: string | null;
  /** One entry per run in flight, oldest first. */
  in_flight: InFlightStatus[];
  /** Workers of this repository still alive while no engine is: nothing will stop them but the owner. */
  orphan_workers: Array<{ticket: string | null; pid: number; end_with: string}>;
  next_pick: string | null;
  remaining: number;
  workable: number;
  last_error: string | null;
  completed_tasks: string[];
  /** Tickets the worker declined, each with its latest reason. */
  declined: Array<{ticket: string; reason: DeclineReason}>;
  /** Why worker slots stay empty beside the running ones, when more than one worker may run. */
  free_slots: FreeSlots | null;
}

/** The command that ends a worker and everything it started; the worker leads its own process group. */
function endWith(pid: number): string {
  return `kill -TERM -- -${pid}`;
}

export function buildStatus(i: StatusInputs): StatusReport {
  const s = i.state;
  return {
    runner: {pid: i.runnerPid, alive: i.runnerAlive, spendLimit: i.spendLimit},
    status: s.status,
    halted: i.halted || s.status === 'halted',
    iteration: s.iteration,
    counters: {
      completed: s.completed_iterations,
      failed: s.failed_iterations,
      consecutive_failures: s.consecutive_failures,
      max_consecutive_failures: i.maxConsecutiveFailures,
      stall_count: s.stall_count || 0,
      max_stall_iterations: i.maxStallIterations,
    },
    current_ticket: currentTicket(s),
    in_flight: s.in_flight.map(r => ({
      ticket: r.ticket,
      pid: r.pid,
      session_id: r.session_id,
      started_at: r.started_at,
      alive: r.pid !== null && i.isAlive(r.pid),
      stale: r.pid !== null && !i.isAlive(r.pid),
      plan: r.plan ?? null,
    })),
    orphan_workers: i.runnerAlive
      ? []
      : s.in_flight.flatMap(r => (r.pid !== null && i.isAlive(r.pid) ? [{ticket: r.ticket, pid: r.pid, end_with: endWith(r.pid)}] : [])),
    next_pick: i.next,
    remaining: i.remaining,
    workable: i.workable,
    last_error: s.last_error,
    completed_tasks: s.completed_tasks,
    declined: declinedTickets(s.declined_tasks ?? []),
    free_slots: i.freeSlots ?? null,
  };
}
