import {basename} from 'path';

import {ticketNaming} from '../config';
import {gcBranches, worktreesDirOf, loopRootOf, approvalProved, eventLine, guardFilesOfPr, issueOfTicket, mergeMode, mergePr, terminalEvent, ticketFromBranch, verdictsHome, workerIdentity, workerWorktree, ticketBranch, type MergeMode} from '../loop';
import type {CommandRunner} from '../ports';
import type {Command, CommandContext} from './command';
import {markRun, moveWorkerTicket, refuseChangedEngine, refuseOtherEngine} from './verify';

interface PrTicketView {
  headRefName: string;
  closingIssuesReferences?: Array<{number: number}>;
}

/**
 * Who merges the pull request, from the pull request itself: every issue its head branch or a closing
 * reference names, as the tracker reads it now. Any one of them that says owner reviews holds the pull
 * request unless the owner's approval of it is proved; one whose text cannot be read holds it too.
 */
function prMergeMode(ctx: Pick<CommandContext, 'run' | 'tracker' | 'config'>, pr: number): MergeMode {
  let view: PrTicketView;
  try {
    view = JSON.parse(ctx.run()(`gh pr view ${pr} --json headRefName,closingIssuesReferences`)) as PrTicketView;
  } catch {
    return 'owner reviews';
  }
  const issues = new Set<number>();
  const fromBranch = issueOfTicket(ticketFromBranch(view.headRefName));
  if (fromBranch !== null) issues.add(fromBranch);
  for (const ref of view.closingIssuesReferences ?? []) issues.add(ref.number);
  for (const issue of issues) {
    let body: string;
    try {
      const read = ctx.tracker().text(issue, {whole: true});
      if (read.exitCode !== 0) return 'owner reviews';
      body = read.stdout;
    } catch {
      return 'owner reviews';
    }
    if (mergeMode(body) !== 'owner reviews') continue;
    const proof = ctx.tracker().approvalProof(issue, ctx.config.owners);
    if (proof === null || !approvalProved(proof)) return 'owner reviews';
  }
  return 'when green';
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

/** The merged ticket's worktree and local branch go when the branch still is what merged; what is kept is told on stderr. */
function removeMergedTicket(ctx: CommandContext, pr: number, head: string): void {
  try {
    const run = ctx.run();
    const branch = run(`gh pr view ${pr} --json headRefName --jq .headRefName`).trim();
    const root = loopRootOf(run, ctx.projectRoot);
    const worktree = workerWorktree(ctx.deps.env ?? process.env);
    const inUse = worktree ? ticketBranch(basename(worktree)) : undefined;
    const report = gcBranches(run, {root, worktreesDir: worktreesDirOf(root, ctx.config.paths.state), inUse}, {branch, mergedHead: head});
    for (const l of [...report.removed, ...report.kept]) console.error(l.action === 'removed' ? `removed ${l.what}` : `kept ${l.what}: ${l.why}`);
  } catch (e) {
    console.error(`merge: PR #${pr} merged but its worktree and branch were not cleaned up: ${(e as Error).message}`);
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
      requiredChecks: config.required_checks,
      mode: prMergeMode(ctx, pr),
      delivered: {tracker: () => ctx.tracker(), intakeLabel: config.tracker.label},
      guardFiles: () => guardFilesOfPr(ctx.run(), ctx.projectRoot, pr),
      onMerged: head => {
        recordOwnerMerge(ctx, pr);
        removeMergedTicket(ctx, pr, head);
      },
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
