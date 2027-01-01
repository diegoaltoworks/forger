/**
 * `run --ticket <n>`: one job builds one named ticket from a new clone. The
 * state and the events come from the state branch, whose lease keeps a second
 * job out. The exit code says how it ended.
 */

import {existsSync} from 'fs';
import {join} from 'path';

import {appTokenRefusal, JOB_KILL_GRACE_SECONDS, parseAllEvents, TICKET_EXIT_CODES, ticketEnd, workerMinutes, type TicketEnd} from '../../loop';
import type {CommandContext} from '../command';

const ENDS: Record<TicketEnd, string> = {
  merged: 'merged',
  failed: 'failed',
  'waiting-for-owner': 'waiting for the owner',
  'set-aside': 'set aside',
  'lease-held': 'not run: another engine holds the lease',
};

/** Why the flags and the config cannot run one ticket; null when they can. */
function refusal(ctx: CommandContext, deadline: number | null): string | null {
  const {values, positionals, config} = ctx;
  if (values.continuous || values.detach || positionals[1] !== undefined) return '--ticket runs one ticket: it takes no iteration count, --continuous or --detach';
  if (config.state.home !== 'branch') return '--ticket needs the state on a branch, which a new clone can read: set state.home to "branch"';
  if (deadline !== null && Number.isNaN(deadline)) return '--deadline must be a time such as 2030-01-01T12:00:00Z';
  const minutes = workerMinutes(config.limits.timeoutMinutes, deadline, (ctx.deps.now ?? Date.now)());
  if (minutes < 1) return 'the deadline leaves no time for a worker';
  return appTokenRefusal(config.credentials.github.source, minutes);
}

export async function runOneTicket(ctx: CommandContext): Promise<void> {
  const {values, config, projectRoot} = ctx;
  const deadline = values.deadline === undefined ? null : Date.parse(values.deadline);
  const refused = refusal(ctx, deadline);
  if (refused !== null) {
    ctx.err(`Not starting: ${refused}.`);
    ctx.setExitCode(TICKET_EXIT_CODES.failed);
    return;
  }
  const named = values.ticket as string;
  const ticket = /^\d+$/.test(named) && ctx.tracker().queue === 'tracker' ? `issue-${named}` : named;
  const now = ctx.deps.now ?? Date.now;
  const done = await ctx.runner.runTicket(ticket, {
    minutes: () => workerMinutes(config.limits.timeoutMinutes, deadline, now()),
    killGraceSeconds: Math.min(config.limits.killGraceSeconds, JOB_KILL_GRACE_SECONDS),
  });
  for (const iteration of done.iterations) {
    const log = join(projectRoot, config.paths.output, `iteration-${iteration}.log`);
    if (existsSync(log)) ctx.out(`Iteration log: ${log}`);
  }
  const leaseHeld = ctx.runner.endedBy === 'lease_held';
  const end = ticketEnd({
    ticket,
    leaseHeld,
    events: leaseHeld ? [] : parseAllEvents(ctx.stateStore.readEvents()).slice(done.eventsBefore),
    completed: !leaseHeld && ctx.backlog.isCompleted(ticket),
    withOwner: done.withOwner,
    known: ctx.backlog.has(ticket),
    notStarted: done.notStarted,
  });
  ctx.out(`${ticket}: ${ENDS[end]}${done.notStarted === null ? '' : ` (no worker started: ${done.notStarted})`}`);
  ctx.setExitCode(TICKET_EXIT_CODES[end]);
}
