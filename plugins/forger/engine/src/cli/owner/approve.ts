import {APPROVAL_ENTRY, OWNER_REVIEW_LABEL, appendDecision, approvalComment, approvedByOwner, decisionEntry, eventLine, mergeMode, terminalEvent, ticketBranch, workerIdentity} from '../../loop';
import type {Command, CommandContext} from '../command';

function refuse(ctx: CommandContext, message: string): void {
  ctx.err(`approve: ${message}`);
  ctx.setExitCode(1);
}

interface ListedPr {
  number: number;
  labels?: Array<{name: string}>;
}

function prsOf(ctx: CommandContext, ticket: string, state: 'open' | 'merged'): ListedPr[] {
  return JSON.parse(ctx.run()(`gh pr list --state ${state} --head ${ticketBranch(ticket)} --json number,labels`) || '[]') as ListedPr[];
}

/** Takes the ticket and its pull request off the owner's list, so the pick takes the ticket again; false when a write failed. */
function release(ctx: CommandContext, issue: number, open: ListedPr[]): boolean {
  try {
    const tracker = ctx.tracker();
    for (const pr of open) {
      if (pr.labels?.some(l => l.name === OWNER_REVIEW_LABEL)) ctx.run()(`gh pr edit ${pr.number} --remove-label ${OWNER_REVIEW_LABEL}`);
    }
    if (!tracker.labels(issue).includes(OWNER_REVIEW_LABEL)) return true;
    return tracker.apply({kind: 'labels', ticket: issue, add: [], remove: [OWNER_REVIEW_LABEL]}, {whole: true}).exitCode === 0;
  } catch {
    return false;
  }
}

export const approve: Command = {
  name: 'approve',
  needs: 'loop',
  flags: ['json'],
  help: `  approve <n> [--json]
                   Record the owner's approval of ticket <n>'s pull request ahead of time, as a comment on the issue whose author is checked;
                   the engine then merges it once green and verified (exit 1 when it refuses: the ticket does not say
                   owner reviews, it is closed or merged, or a worker runs the command)`,
  run(ctx) {
    const {positionals, values, stateStore} = ctx;
    const raw = positionals[1] ?? '';
    if (!/^#?\d+$/.test(raw)) return refuse(ctx, 'usage: approve <issue-number>');
    if (workerIdentity(ctx.deps.env ?? process.env)) return refuse(ctx, 'an approval is the owner\'s word; a worker never records one');
    const issue = parseInt(raw.replace(/^#/, ''), 10);
    const ticket = `issue-${issue}`;
    const tracker = ctx.tracker();
    if (tracker.queue !== 'tracker') return refuse(ctx, 'approvals are recorded on a tracker issue; the backlog is a file');
    const view = tracker.text(issue, {whole: true});
    if (view.exitCode !== 0) return refuse(ctx, `#${issue} is not an issue in the tracker`);
    if (tracker.state(issue).state !== 'OPEN') return refuse(ctx, `#${issue} is closed; there is nothing left to merge`);
    const open = prsOf(ctx, ticket, 'open');
    if (open.length === 0 && prsOf(ctx, ticket, 'merged').length > 0) return refuse(ctx, `the pull request of #${issue} is already merged`);
    if (mergeMode(view.stdout) !== 'owner reviews') return refuse(ctx, `#${issue} does not say "owner reviews"; the engine already merges it when green`);
    const who = tracker.account({whole: true});
    const login = who.exitCode === 0 ? who.stdout.trim() : '';
    if (login === '') return refuse(ctx, 'cannot tell who is approving; the tracker returned no account');
    const now = new Date();
    if (!approvedByOwner(view.stdout)) {
      const body = appendDecision(view.stdout, decisionEntry(APPROVAL_ENTRY, login, now.toISOString().slice(0, 10)));
      if (tracker.apply({kind: 'body', ticket: issue, body}, {whole: true}).exitCode !== 0) return refuse(ctx, `could not update #${issue}`);
    }
    // The comment is the proof: the tracker names its author, which text in the body cannot show.
    if (tracker.apply({kind: 'comment', ticket: issue, body: approvalComment('approved')}, {whole: true}).exitCode !== 0) {
      return refuse(ctx, `could not record the approval on #${issue}`);
    }
    const released = release(ctx, issue, open);
    if (!released) ctx.err(`approve: recorded the approval, but could not remove the ${OWNER_REVIEW_LABEL} label from #${issue} or its pull request; remove it by hand`);
    try {
      stateStore.appendEvent(eventLine(terminalEvent('approved', 0, ticket, `by ${login}`, now)), now);
    } catch (e) {
      ctx.err(`approve: recorded on #${issue}, but the event was not written: ${(e as Error).message}`);
    }
    if (values.json) ctx.out(JSON.stringify({issue, approved_by: login, released}));
    else ctx.out(`Approved #${issue}. The engine merges its pull request once it is green and verified.`);
  },
};
