import {VIEWER_COMMAND} from '../backlog';
import {loopAccounts, ticketNaming} from '../config';
import {filedLabels} from '../tracker';
import {ciConfigured, mergePr, parseAllEvents, recover as recoverHalt, standingHalt, ticketBranch, verdictsHome, viewPr, type OpenPrPorts} from '../loop';
import type {Command, CommandContext} from './command';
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
        const pr = viewPr(run, first.number, ciConfigured(run, config.base_branch));
        return pr ? {number: pr.number, author: first.author?.login ?? '', checks: pr.checks, failing_checks: pr.failing_checks} : null;
      }, null);
    },
    loopAccounts: () => quiet(() => loopAccounts(ctx.run()(VIEWER_COMMAND).trim(), config.tracker.loop_logins), []),
    verify: pr => verifyFor(ctx, pr),
    async merge(pr) {
      const r = await mergePr(ctx.run(), {
        pr,
        baseBranch: config.base_branch,
        verdictsDir: verdictsHome(ctx.run(), ctx.projectRoot, config.paths.verdicts),
        timeoutMs: parseInt(ctx.values.timeout as string, 10) * 1000,
        ticketNaming: ticketNaming(config),
        delivered: {tracker: () => ctx.tracker(), intakeLabel: config.tracker.label},
      });
      if (r.ticket_warning) console.error(r.ticket_warning);
      return {merged: r.merged, reason: r.reason ?? null};
    },
  };
}

export const recover: Command = {
  name: 'recover',
  needs: 'loop',
  flags: ['json'],
  help: `  recover [--json] Recover the standing halt when its recovery is known and checkable: an unverified merge is
                   verified, and a pass resumes the loop (a recovered event); a block or unclear keeps the HALT and
                   files a ticket for the revert. Any other halt stays, with the one recommended action`,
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
    });
    console.log(values.json ? JSON.stringify(result) : result.detail);
    if (!result.recovered && result.kind !== 'none') process.exitCode = 1;
  },
};
