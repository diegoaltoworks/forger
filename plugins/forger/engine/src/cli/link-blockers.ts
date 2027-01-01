import {linkBlockers} from '../backlog';
import type {Command} from './command';

export const linkBlockersCommand: Command = {
  name: 'link-blockers',
  needs: 'root',
  flags: ['json', 'issue'],
  help: `  link-blockers --issue N [--json]
                   Link every issue under the issue's "Blocked by" heading as a native
                   blocked-by, so a dependency written in prose is one the engine sees`,
  run(ctx) {
    const {values, tracker} = ctx;
    const issue = Number(values.issue);
    if (!Number.isInteger(issue) || issue <= 0) {
      ctx.err('link-blockers: --issue N is required');
      ctx.setExitCode(1);
      return;
    }
    try {
      const result = linkBlockers(tracker(), issue);
      ctx.out(
        values.json
          ? JSON.stringify(result)
          : `#${issue}: linked ${result.linked.map(n => `#${n}`).join(', ') || 'nothing'}; already linked ${result.already.map(n => `#${n}`).join(', ') || 'nothing'}${result.missing.length > 0 ? `; missing ${result.missing.map(n => `#${n}`).join(', ')}` : ''}`
      );
    } catch (e) {
      ctx.err((e as Error).message);
      ctx.setExitCode(1);
    }
  },
};
