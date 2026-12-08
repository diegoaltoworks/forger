import {existsSync, readFileSync} from 'fs';

import {parseSafetyConfig, SAFETY_PATH} from '../../checks';
import {forgerPath} from '../../config';
import {closeSuperseded, dependencyReport, eventLine, formatClosing, fileDependencyTickets, formatDependencies, formatFiling, terminalEvent} from '../../loop';
import type {Command, CommandContext} from '../command';

function auditCommand(projectRoot: string): string | null {
  const file = forgerPath(projectRoot, SAFETY_PATH);
  return existsSync(file) ? (parseSafetyConfig(readFileSync(file, 'utf-8')).audit_command ?? null) : null;
}

const planned = (ctx: CommandContext) => dependencyReport(ctx.projectRoot, ctx.capture(), ctx.config.deps.cooldown_days, new Date(), ctx.config.deps.advisory_command);

function close(ctx: CommandContext): void {
  const {config} = ctx;
  const {error, ...done} = closeSuperseded({tracker: ctx.tracker(), capture: ctx.capture(), baseBranch: config.base_branch, botLogins: config.deps.bot_logins});
  console.log(ctx.values.json ? JSON.stringify(done) : formatClosing(done));
  if (error) throw new Error(error);
}

function file(ctx: CommandContext): void {
  const {config, projectRoot} = ctx;
  const tracker = ctx.tracker();
  if (tracker.queue !== 'tracker') throw new Error('dependency tickets are filed as issues, and the backlog is a file');
  const report = planned(ctx);
  const filing = fileDependencyTickets(
    {tracker, capture: ctx.capture(), intakeLabel: config.tracker.label, maxTickets: config.deps.max_tickets, audit: auditCommand(projectRoot), baseBranch: config.base_branch, botLogins: config.deps.bot_logins},
    report
  );
  if (filing.filed.length > 0) {
    const numbers = filing.filed.map(f => f.ticket);
    const reason = filing.error ?? `filed ${numbers.map(n => `#${n}`).join(', ')}`;
    const now = new Date();
    ctx.stateStore.appendEvent(eventLine(terminalEvent('deps_filed', 0, null, reason, now, {filed: numbers})), now);
  }
  const {error, ...done} = filing;
  console.log(ctx.values.json ? JSON.stringify({measured: report.measured, ...done}) : [...(report.measured ? [] : [formatDependencies(report)]), formatFiling(filing)].join('\n'));
  if (error) throw new Error(error);
}

export const deps: Command = {
  name: 'deps',
  needs: 'config',
  flags: ['json', 'plan', 'file-ticket', 'close-superseded'],
  help: `  deps --plan [--json]
                   For each direct dependency, the newest stable version published for at least \`deps.cooldown_days\`:
                   patch and minor bumps, majors, and what the cooldown holds back; a release that fixes an advisory
                   \`deps.advisory_command\` names skips the cooldown. Changes nothing
  deps --file [--json]
                   File the plan as queued tickets: one for all patch and minor bumps, one for each major, at most
                   \`deps.max_tickets\` for each run; none for what an open ticket already holds. Changes no file
  deps --close-superseded [--json]
                   Close each open pull request of a \`deps.bot_logins\` account whose bump is on the base branch,
                   with a comment that points to what made it`,
  run(ctx) {
    const fail = (message: string): void => {
      console.error(`deps: ${message}`);
      process.exitCode = 1;
    };
    const filing = ctx.values['file-ticket'];
    const closing = ctx.values['close-superseded'];
    if ([ctx.values.plan, filing, closing].filter(Boolean).length !== 1) return fail('pass one of --plan, --file, --close-superseded');
    try {
      if (filing) return file(ctx);
      if (closing) return close(ctx);
      const report = planned(ctx);
      console.log(ctx.values.json ? JSON.stringify(report) : formatDependencies(report));
    } catch (e) {
      fail((e as Error).message);
    }
  },
};
