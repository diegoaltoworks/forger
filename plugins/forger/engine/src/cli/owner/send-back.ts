import {homedir} from 'os';

import {appendDecision, approvalComment, approvedByOwner, decisionEntry, eventLine, issueOfTicket, mergeMode, OWNER_REVIEW_LABEL, postable, terminalEvent, ticketFromBranch, WITHDRAWAL_ENTRY} from '../../loop';
import {quote} from '../../tracker';
import type {Command, CommandContext} from '../command';

function refuse(message: string): void {
  console.error(`send-back: ${message}`);
  process.exitCode = 1;
}

interface PrView {
  state: string;
  headRefName: string;
  headRefOid: string;
}

function viewPr(ctx: CommandContext, pr: number): PrView | null {
  try {
    return JSON.parse(ctx.run()(`gh pr view ${pr} --json state,headRefName,headRefOid`)) as PrView;
  } catch {
    return null;
  }
}

/** False when the approval still stands, so the loop could merge what the owner returned. */
function withdrawApproval(ctx: CommandContext, issue: number, body: string, now: Date): boolean {
  const tracker = ctx.tracker();
  const who = tracker.account({whole: true});
  const login = who.exitCode === 0 ? who.stdout.trim() : '';
  if (login === '') return false;
  if (approvedByOwner(body)) {
    const next = appendDecision(body, decisionEntry(WITHDRAWAL_ENTRY, login, now.toISOString().slice(0, 10)));
    if (tracker.apply({kind: 'body', ticket: issue, body: next}, {whole: true}).exitCode !== 0) return false;
  }
  return tracker.apply({kind: 'comment', ticket: issue, body: approvalComment('withdrawn')}, {whole: true}).exitCode === 0;
}

export const sendBack: Command = {
  name: 'send-back',
  needs: 'config',
  flags: ['json', 'pr'],
  help: `  send-back --pr N "<why>" [--json]
                   Return an owner-review pull request to the loop: remove owner-review from it and its ticket,
                   record a sent_back event and comment why on the pull request; the next worker is told,
                   and an approval given ahead of time is withdrawn
                   (exit 1 when the pull request is not open or its ticket does not say owner reviews)`,
  run(ctx) {
    const {values, positionals} = ctx;
    const pr = parseInt((values.pr as string | undefined) ?? '', 10);
    const why = (positionals[1] ?? '').trim();
    if (Number.isNaN(pr) || why === '') return refuse('usage: send-back --pr N "<why>"');
    const tracker = ctx.tracker();
    if (tracker.queue !== 'tracker') return refuse('owner-review is a label on a tracker ticket; this backlog is a file');
    const view = viewPr(ctx, pr);
    if (!view) return refuse(`PR #${pr} cannot be read`);
    if (view.state !== 'OPEN') return refuse(`PR #${pr} is not open (${view.state.toLowerCase()})`);
    const ticket = ticketFromBranch(view.headRefName);
    const issue = issueOfTicket(ticket);
    if (issue === null) return refuse(`the branch "${view.headRefName}" of PR #${pr} names no ticket`);
    const text = tracker.text(issue, {whole: true});
    if (text.exitCode !== 0) return refuse(`#${issue} cannot be read from the tracker`);
    if (mergeMode(text.stdout) !== 'owner reviews') return refuse(`#${issue} does not say "owner reviews", so the loop already works on PR #${pr}`);
    const now = new Date();
    // First, so an engine that sees the ticket back in the queue also sees why.
    ctx.stateStore.appendEvent(eventLine(terminalEvent('sent_back', 0, ticket, `PR #${pr}: ${why}`, now, {head: view.headRefOid})), now);
    if (!withdrawApproval(ctx, issue, text.stdout, now)) {
      return refuse(`could not withdraw the approval on #${issue}; run it again`);
    }
    if (tracker.apply({kind: 'labels', ticket: issue, add: [], remove: [OWNER_REVIEW_LABEL]}, {whole: true}).exitCode !== 0) {
      return refuse(`could not remove ${OWNER_REVIEW_LABEL} from #${issue}; run it again`);
    }
    const comment = postable(`Sent back by the owner: ${why}`, ctx.projectRoot, homedir());
    const unfinished: string[] = [];
    for (const command of [`gh pr edit ${pr} --remove-label ${OWNER_REVIEW_LABEL}`, `gh pr comment ${pr} --body ${quote(comment)}`]) {
      try {
        ctx.run()(command);
      } catch {
        unfinished.push(command);
      }
    }
    for (const command of unfinished) console.error(`send-back: #${issue} is back in the queue, but this failed; run it yourself: ${command}`);
    if (values.json) console.log(JSON.stringify({pr, ticket, why, unfinished}));
    else console.log(`PR #${pr} is back with the loop; the next worker on #${issue} is told why.`);
  },
};
