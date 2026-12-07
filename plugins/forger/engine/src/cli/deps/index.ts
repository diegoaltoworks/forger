import {dependencyReport, formatDependencies} from '../../loop';
import type {Command} from '../command';

export const deps: Command = {
  name: 'deps',
  needs: 'config',
  flags: ['json', 'plan'],
  help: `  deps --plan [--json]
                   For each direct dependency, the newest stable version published for at least \`deps.cooldown_days\`:
                   patch and minor bumps, majors, and what the cooldown holds back. Changes nothing`,
  run(ctx) {
    const fail = (message: string): void => {
      console.error(`deps: ${message}`);
      process.exitCode = 1;
    };
    if (!ctx.values.plan) return fail('pass --plan');
    try {
      const report = dependencyReport(ctx.projectRoot, ctx.capture(), ctx.config.deps.cooldown_days, new Date());
      console.log(ctx.values.json ? JSON.stringify(report) : formatDependencies(report));
    } catch (e) {
      fail((e as Error).message);
    }
  },
};
