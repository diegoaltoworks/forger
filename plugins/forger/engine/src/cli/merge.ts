import {gcBranches, worktreesDirOf, loopRootOf, eventLine, mergeGates, mergePr, terminalEvent, ticketFromBranch, type MergeGateInputs} from '../loop';
import type {Command, CommandContext} from './command';
import {refuseChangedEngine, refuseWorker} from './verify';

export function mergeGateInputs(ctx: CommandContext): MergeGateInputs {
  return {run: () => ctx.run(), tracker: () => ctx.tracker(), config: ctx.config, projectRoot: ctx.projectRoot, events: () => ctx.stateStore.readEvents()};
}

/** A merge by hand is news to a loop that waits on the owner; the engine's own merges do not pass here. */
function recordOwnerMerge(ctx: CommandContext, pr: number): void {
  let ticket: string | null = null;
  try {
    ticket = ticketFromBranch(ctx.run()(`gh pr view ${pr} --json headRefName --jq .headRefName`).trim());
  } catch {
    // The event is what wakes the supervisor, so it is written without a ticket.
  }
  try {
    ctx.stateStore.appendEvent(eventLine(terminalEvent('owner_merged', 0, ticket, `PR #${pr}`)), new Date());
  } catch (e) {
    ctx.err(`merge: PR #${pr} merged but the event was not recorded: ${(e as Error).message}`);
  }
}

/** The merged ticket's worktree and local branch go when the branch still is what merged; what is kept is told on stderr. */
function removeMergedTicket(ctx: CommandContext, pr: number, head: string): void {
  try {
    const run = ctx.run();
    const branch = run(`gh pr view ${pr} --json headRefName --jq .headRefName`).trim();
    const root = loopRootOf(run, ctx.projectRoot);
    const report = gcBranches(run, {root, worktreesDir: worktreesDirOf(root, ctx.config.paths.state)}, {branch, mergedHead: head});
    for (const l of [...report.removed, ...report.kept]) ctx.err(l.action === 'removed' ? `removed ${l.what}` : `kept ${l.what}: ${l.why}`);
  } catch (e) {
    ctx.err(`merge: PR #${pr} merged but its worktree and branch were not cleaned up: ${(e as Error).message}`);
  }
}

export const merge: Command = {
  name: 'merge',
  needs: 'config',
  flags: ['json', 'pr', 'timeout'],
  help: `  merge --pr N [--json] [--timeout S]
                   Wait for every check on the PR to finish, squash-merge only if all passed; on a GitHub tracker
                   a merge into a base that is not the default branch also closes the ticket;
                   a merge by hand records an owner_merged event, which wakes the supervisor
                   (exit 1 when it refuses: the owner sent this head back and no worker has pushed a new one (no label is touched),
                   the ticket says owner reviews and has no approval, a failed check, still pending at the timeout,
                   or no passing verify verdict for the PR head that the engine recorded, or uncommitted changes in the engine's own source that outlast limits.engineChangedWaitSeconds,
                   or a worker runs it: worker_denied is recorded, and the engine merges after the run)`,
  async run(ctx) {
    const {values} = ctx;
    const pr = parseInt((values.pr as string | undefined) ?? '', 10);
    if (Number.isNaN(pr)) {
      ctx.err('Usage: merge --pr N [--json] [--timeout S]');
      ctx.setExitCode(1);
      return;
    }
    if (refuseWorker(ctx, 'merge') || (await refuseChangedEngine(ctx, 'merge'))) return;
    const r = await mergePr(ctx.run(), {
      ...mergeGates(mergeGateInputs(ctx), pr),
      timeoutMs: parseInt(values.timeout as string, 10) * 1000,
      onMerged: head => {
        recordOwnerMerge(ctx, pr);
        removeMergedTicket(ctx, pr, head);
      },
    });
    if (r.ticket_warning) ctx.err(r.ticket_warning);
    if (!r.merged) ctx.setExitCode(1);
    ctx.out(values.json ? JSON.stringify(r) : r.merged ? `PR #${r.pr} merged, checks ${r.checks}` : `PR #${r.pr} not merged: ${r.reason}`);
  },
};
