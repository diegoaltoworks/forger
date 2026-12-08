import {existsSync, readFileSync} from 'fs';

import {parseSafetyConfig, SAFETY_PATH} from '../../checks';
import {forgerPath} from '../../config';
import {dependencyReport, eventLine, fileDependencyTickets, formatDependencies, formatFiling, terminalEvent} from '../../loop';
import type {Command, CommandContext} from '../command';

function auditCommand(projectRoot: string): string | null {
  const file = forgerPath(projectRoot, SAFETY_PATH);
  return existsSync(file) ? (parseSafetyConfig(readFileSync(file, 'utf-8')).audit_command ?? null) : null;
}

function file(ctx: CommandContext): void {
  const {config, projectRoot} = ctx;
  const tracker = ctx.tracker();
  if (tracker.queue !== 'tracker') throw new Error('dependency tickets are filed as issues, and the backlog is a file');
  const report = dependencyReport(projectRoot, ctx.capture(), config.deps.cooldown_days, new Date());
  const filing = fileDependencyTickets(
    {tracker, capture: ctx.capture(), intakeLabel: config.tracker.label, maxTickets: config.deps.max_tickets, audit: auditCommand(projectRoot)},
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
  flags: ['json', 'plan', 'file-ticket'],
  help: `  deps --plan [--json]
                   For each direct dependency, the newest stable version published for at least \`deps.cooldown_days\`:
                   patch and minor bumps, majors, and what the cooldown holds back. Changes nothing
  deps --file [--json]
                   File the plan as queued tickets: one for all patch and minor bumps, one for each major, at most
                   \`deps.max_tickets\` for each run; none for what an open ticket already holds. Changes no file`,
  run(ctx) {
    const fail = (message: string): void => {
      console.error(`deps: ${message}`);
      process.exitCode = 1;
    };
    const filing = ctx.values['file-ticket'];
    if (ctx.values.plan === filing) return fail('pass one of --plan, --file');
    try {
      if (filing) return file(ctx);
      const report = dependencyReport(ctx.projectRoot, ctx.capture(), ctx.config.deps.cooldown_days, new Date());
      console.log(ctx.values.json ? JSON.stringify(report) : formatDependencies(report));
    } catch (e) {
      fail((e as Error).message);
    }
  },
};
