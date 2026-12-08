import {ticketNaming} from '../config';
import {eventLine, issueOfTicket, mergePr, effectiveMergeMode, terminalEvent, ticketFromBranch, verdictsHome, workerIdentity} from '../loop';
import type {CommandRunner, Tracker} from '../ports';
import type {Command, CommandContext} from './command';
import {markRun, moveWorkerTicket, refuseChangedEngine, refuseOtherEngine} from './verify';

/** The ticket body of the worker calling `merge`; null when the caller is no worker or the issue cannot be read. */
function workerTicketBody(tracker: () => Pick<Tracker, 'text'>, env: Record<string, string | undefined>): string | null {
  const issue = issueOfTicket(workerIdentity(env)?.ticket ?? null);
  if (issue === null) return null;
  try {
    return tracker().text(issue);
  } catch {
    return null;
  }
}

/** The pull request's address, or nothing when it cannot be read. */
function prAddress(run: CommandRunner, pr: number): string | undefined {
  try {
    return run(`gh pr view ${pr} --json url --jq .url`).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** A worker's merge is the engine's own work; any other is news to a loop that waits on the owner. */
function recordOwnerMerge(ctx: CommandContext, pr: number): void {
  if (workerIdentity(ctx.deps.env ?? process.env)) return;
  let ticket: string | null = null;
  try {
    ticket = ticketFromBranch(ctx.run()(`gh pr view ${pr} --json headRefName --jq .headRefName`).trim());
  } catch {
    // The event is what wakes the supervisor, so it is written without a ticket.
  }
  try {
    ctx.stateStore.appendEvent(eventLine(terminalEvent('owner_merged', 0, ticket, `PR #${pr}`)), new Date());
  } catch (e) {
    console.error(`merge: PR #${pr} merged but the event was not recorded: ${(e as Error).message}`);
  }
}

export const merge: Command = {
  name: 'merge',
  needs: 'config',
  flags: ['json', 'pr', 'timeout'],
  help: `  merge --pr N [--json] [--timeout S]
                   Wait for every check on the PR to finish, squash-merge only if all passed; on a GitHub tracker
                   a merge into a base that is not the default branch also closes the ticket;
                   a merge run outside a worker records an owner_merged event, which wakes the supervisor
                   (exit 1 when it refuses: the ticket says owner reviews and has no approval, a failed check, still pending at the timeout,
                   or no passing verify verdict for the PR head, or uncommitted changes in the engine's own source that outlast limits.engineChangedWaitSeconds,
                   or a worker running it from another engine than the one that started it: worker_denied is recorded and the command to run is printed)`,
  async run(ctx) {
    const {values, config} = ctx;
    const pr = parseInt((values.pr as string | undefined) ?? '', 10);
    if (Number.isNaN(pr)) {
      console.error('Usage: merge --pr N [--json] [--timeout S]');
      process.exitCode = 1;
      return;
    }
    if (refuseOtherEngine(ctx, 'merge') || (await refuseChangedEngine(ctx, 'merge'))) return;
    const r = await mergePr(ctx.run(), {
      pr,
      baseBranch: config.base_branch,
      verdictsDir: verdictsHome(ctx.run(), ctx.projectRoot, config.paths.verdicts),
      timeoutMs: parseInt(values.timeout as string, 10) * 1000,
      ticketNaming: ticketNaming(ctx.config),
      mode: effectiveMergeMode(workerTicketBody(() => ctx.tracker(), ctx.deps.env ?? process.env)),
      delivered: {tracker: () => ctx.tracker(), intakeLabel: config.tracker.label},
      onMerged: () => recordOwnerMerge(ctx, pr),
    });
    if (r.ticket_warning) console.error(r.ticket_warning);
    if (!r.merged) process.exitCode = 1;
    else {
      markRun(ctx, {step: 'merge', at: Date.now()});
      moveWorkerTicket(ctx, 'done', prAddress(ctx.run(), pr));
    }
    console.log(values.json ? JSON.stringify(r) : r.merged ? `PR #${r.pr} merged, checks ${r.checks}` : `PR #${r.pr} not merged: ${r.reason}`);
  },
};
