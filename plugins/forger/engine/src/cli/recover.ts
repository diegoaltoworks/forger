import {VIEWER_COMMAND} from '../backlog';
import {loopAccounts, ticketNaming} from '../config';
import {filedLabels} from '../tracker';
import {ciConfigured, closingPrOf, guardFilesOfPr, issueNumber, mergePr, parseAllEvents, recover as recoverHalt, standingHalt, ticketBranch, unresolvedTickets, verdictsHome, updateBranch, viewPr, waitForNewHead, behindState, failingJobs, logTail, type FailingLog, type OpenPrPorts, type TicketNow} from '../loop';
import type {Command, CommandContext} from './command';
import type {CommandRunner} from '../ports';
import {verifyOne} from './verify';

async function verifyFor(ctx: CommandContext, pr: number): Promise<{decision: Awaited<ReturnType<typeof verifyOne>>['decision']; open: string[]}> {
  const r = await verifyOne(ctx, pr);
  return {decision: r.decision, open: r.entries.filter(e => e.verdict !== 'met').map(e => `${e.criterion} ${e.verdict}`)};
}

function quiet<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

const LOGGED_CHECKS = 3;

/** The end of the log of each failing Actions check, for the worker's note; a log that cannot be read is left out. */
function failingLogs(run: CommandRunner, pr: number): FailingLog[] {
  return quiet(() => {
    const rollup = (JSON.parse(run(`gh pr view ${pr} --json statusCheckRollup`)) as {statusCheckRollup?: unknown}).statusCheckRollup;
    return failingJobs(rollup)
      .filter((c): c is typeof c & {job: string} => c.job !== null)
      .slice(0, LOGGED_CHECKS)
      .flatMap(c => {
        const tail = quiet(() => logTail(run(`gh run view --job ${c.job} --log-failed`)), []);
        return tail.length > 0 ? [{name: c.name, tail}] : [];
      });
  }, []);
}

/** The engine's way from a picked ticket's open pull request to a merge: the `verify` and `merge` that `recover` uses. */
export function openPrPorts(ctx: CommandContext): OpenPrPorts {
  const {config} = ctx;
  return {
    find(ticket) {
      return quiet(() => {
        const run = ctx.run();
        const listed = JSON.parse(run(`gh pr list --state open --head ${ticketBranch(ticket)} --json number,author`)) as {number: number; author?: {login?: string}}[];
        const first = listed[0];
        if (!first) return null;
        const pr = viewPr(run, first.number, ciConfigured(run, config.base_branch), config.required_checks);
        return pr ? {number: pr.number, author: first.author?.login ?? '', checks: pr.checks, failing_checks: pr.failing_checks, ...(pr.checks === 'failure' ? {failing_logs: failingLogs(run, pr.number)} : {}), ...behindState(run, pr, config.base_branch)} : null;
      }, null);
    },
    loopAccounts: () => quiet(() => loopAccounts(ctx.run()(VIEWER_COMMAND).trim(), config.tracker.loop_logins), []),
    update: pr => updateBranch(ctx.run(), ctx.capture(), pr, config.base_branch),
    newHeadChecks(pr, from) {
      const run = ctx.run();
      const ci = ciConfigured(run, config.base_branch);
      return waitForNewHead(() => viewPr(run, pr, ci, config.required_checks), from, {timeoutMs: parseInt(ctx.values.timeout as string, 10) * 1000, sleep: ctx.deps.sleep});
    },
    verify: pr => verifyFor(ctx, pr),
    async merge(pr) {
      const r = await mergePr(ctx.run(), {
        pr,
        baseBranch: config.base_branch,
        verdictsDir: verdictsHome(ctx.run(), ctx.projectRoot, config.paths.verdicts),
        timeoutMs: parseInt(ctx.values.timeout as string, 10) * 1000,
        ticketNaming: ticketNaming(config),
        requiredChecks: config.required_checks,
        guardFiles: () => guardFilesOfPr(ctx.run(), ctx.projectRoot, pr),
        delivered: {tracker: () => ctx.tracker(), intakeLabel: config.tracker.label},
      });
      if (r.ticket_warning) console.error(r.ticket_warning);
      return {merged: r.merged, reason: r.reason ?? null};
    },
  };
}

/** The ticket as the tracker has it now; null when it names no issue or cannot be read. */
function ticketNow(ctx: CommandContext, ticket: string): TicketNow | null {
  const issue = issueNumber(ticket);
  if (issue === null) return null;
  return quiet<TicketNow | null>(() => {
    const tracker = ctx.tracker();
    const fact = tracker.ticketFacts([issue]).get(issue);
    return {closed: fact?.closed === true, merged: (fact?.mergedPr ?? null) !== null, facts: tracker.facts(issue)};
  }, null);
}

export const recover: Command = {
  name: 'recover',
  needs: 'loop',
  flags: ['json'],
  help: `  recover [--json] Recover the standing halt when its recovery is known and checkable: an unverified merge is
                   verified, and a pass resumes the loop (a recovered event); a block or unclear keeps the HALT and
                   files a ticket for the revert. A halt on set-asides clears once every ticket it names has changed or
                   merged. Any other halt stays, with the one recommended action`,
  async run(ctx) {
    const {values, runner, stateStore, config} = ctx;
    const halt = runner.statusReport().halted ? standingHalt(parseAllEvents(stateStore.readEvents())) : null;
    const result = await recoverHalt(halt, {
      verify: pr => verifyFor(ctx, pr),
      fileTicket(title, body) {
        const tracker = ctx.tracker();
        return tracker.apply({kind: 'file', title, body, labels: filedLabels(tracker.queue, config.tracker.label)}).trim();
      },
      resume: detail => runner.recoverHalt(detail),
      haltTexts: () => runner.haltTexts(),
      mergedPrOfTicket: ticket => closingPrOf(ctx.tracker())(ticket),
      unresolved: tickets => unresolvedTickets(tickets, runner.setAsides(), ticket => ticketNow(ctx, ticket)),
    });
    console.log(values.json ? JSON.stringify(result) : result.detail);
    if (!result.recovered && result.kind !== 'none') process.exitCode = 1;
  },
};
