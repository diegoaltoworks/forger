import {APPROVAL_ENTRY, answerCommands, answeredEvent, appendDecision, decisionEntry, eventLine, haltedOnIssue, parseAllEvents, setAsideReasons, standingHalt} from '../../loop';
import type {Command, CommandContext} from '../command';

function refuse(ctx: CommandContext, message: string): void {
  ctx.err(`decide: ${message}`);
  ctx.setExitCode(1);
}

export const decide: Command = {
  name: 'decide',
  needs: 'loop',
  flags: ['json'],
  help: `  decide <n> "<text>" [--json]
                   Record the owner's answer under the Decisions section of issue <n>, with who decided and the date;
                   when the loop is halted on that ticket, the halt is cleared with <n> as the cause;
                   when the loop set the ticket aside, it comes back to the queue`,
  run(ctx) {
    const {positionals, values, config, runner, stateStore} = ctx;
    const raw = positionals[1] ?? '';
    const text = (positionals[2] ?? '').trim();
    if (!/^#?\d+$/.test(raw) || text === '') return refuse(ctx, 'usage: decide <issue-number> "<text>"');
    // That entry lets the engine merge, so it is written only by the command that refuses a worker and records the event.
    if (text === APPROVAL_ENTRY) return refuse(ctx, `an approval is recorded with \`approve ${raw}\``);
    const issue = parseInt(raw.replace(/^#/, ''), 10);
    const tracker = ctx.tracker();
    if (tracker.queue !== 'tracker') return refuse(ctx, 'decisions are recorded on a GitHub issue; the tracker is not github');
    const view = tracker.text(issue, {whole: true});
    if (view.exitCode !== 0) return refuse(ctx, `#${issue} is not an issue in the tracker`);
    const who = tracker.account({whole: true});
    const login = who.exitCode === 0 ? who.stdout.trim() : '';
    if (login === '') return refuse(ctx, 'cannot tell who is deciding; gh api user returned no login');
    const date = new Date().toISOString().slice(0, 10);
    const body = appendDecision(view.stdout, decisionEntry(text, login, date));
    const edit = tracker.apply({kind: 'body', ticket: issue, body}, {whole: true});
    if (edit.exitCode !== 0) return refuse(ctx, `could not update #${issue}`);
    const events = parseAllEvents(stateStore.readEvents());
    const halt = standingHalt(events);
    const wasSetAside = setAsideReasons(events).has(issue);
    let requeued = false;
    if (wasSetAside) {
      requeued = answerCommands(issue, config.tracker.label).every(w => tracker.apply(w, {whole: true}).exitCode === 0);
      if (!requeued) ctx.err(`decide: recorded the decision, but could not return #${issue} to the queue; relabel it by hand`);
    }
    const now = new Date();
    const answered = requeued ? answeredEvent(events, issue, text, now) : null;
    if (answered) {
      try {
        stateStore.appendEvent(eventLine(answered), now);
      } catch (e) {
        ctx.err(`decide: #${issue} is back in the queue, but a running engine will not see it until it restarts: ${(e as Error).message}`);
      }
    }
    const cleared = haltedOnIssue(halt, issue);
    if (cleared) runner.clearHalt('halt_cleared', null, {cause: issue, notADefect: null}, text);
    if (values.json) ctx.out(JSON.stringify({issue, decided_by: login, date, halt_cleared: cleared, requeued}));
    else ctx.out(`Recorded under Decisions on #${issue}.${cleared ? ' The halt on this ticket is cleared.' : ''}${requeued ? ' It is back in the queue.' : ''}`);
  },
};
