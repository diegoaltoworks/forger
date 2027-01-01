import {readFileSync} from 'fs';

import {fileReplay, parseRequests, planReplay, refusalText, replayRefusals} from '../replay';
import type {Command} from './command';

export const replay: Command = {
  name: 'replay',
  needs: 'config',
  flags: ['json', 'file', 'dry-run', 'refusals'],
  help: `  replay --file requests.json [--dry-run] [--json]
                   File the stored owner requests as issues in this repository, in order, each with its
                   blocked-by set. Run it in a fresh copy of the sample repository. --dry-run prints the plan only
  replay --refusals [--json]
                   Offer each bad merge, built as data, to the decision merge makes; reads and changes
                   nothing in the repository (exit 1 when one is accepted, is refused for another reason,
                   or the sound pull request is refused)`,
  async run(ctx) {
    const {values} = ctx;
    if (values.refusals) {
      const report = await replayRefusals();
      if (!report.ok) ctx.setExitCode(1);
      ctx.out(values.json ? JSON.stringify(report) : refusalText(report));
      return;
    }
    const file = values.file as string | undefined;
    if (!file) {
      ctx.err('Usage: replay --file requests.json [--dry-run] [--json], or replay --refusals [--json]');
      ctx.setExitCode(1);
      return;
    }
    try {
      const parsed = parseRequests(readFileSync(file, 'utf-8'));
      if (!parsed.ok) {
        ctx.err(`replay: ${file} is not a valid request set:\n${parsed.problems.map(p => `  ${p}`).join('\n')}`);
        ctx.setExitCode(1);
        return;
      }
      const plan = planReplay(parsed.requests);
      if (values['dry-run']) {
        ctx.out(values.json ? JSON.stringify(plan) : plan.map(p => `${p.position}. ${p.title}${p.blockedBy.length ? ` (after ${p.blockedBy.join(', ')})` : ''}`).join('\n'));
        return;
      }
      const filed = fileReplay(ctx.tracker(), plan, ctx.config.tracker.label);
      ctx.out(values.json ? JSON.stringify(filed) : filed.map(f => `#${f.number} ${f.title}${f.blockedBy.length ? ` (blocked by ${f.blockedBy.map(n => `#${n}`).join(', ')})` : ''}`).join('\n'));
    } catch (e) {
      ctx.err(`replay: ${(e as Error).message}`);
      ctx.setExitCode(1);
    }
  },
};
