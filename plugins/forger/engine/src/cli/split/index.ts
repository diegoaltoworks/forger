import {join} from 'path';

import {fileDrafts, latestParts, parseAllEvents, readDeclineRecord} from '../../loop';
import type {Command} from '../command';

function refuse(message: string): void {
  console.error(`split: ${message}`);
  process.exitCode = 1;
}

export const split: Command = {
  name: 'split',
  needs: 'config',
  flags: ['json'],
  help: `  split <n> [--json]
                   File one draft issue for each part the latest decline of issue <n> named (decline --part),
                   with no intake label; a part already filed is not filed again. Exit 1 with no parts recorded`,
  run(ctx) {
    const {positionals, values, config, projectRoot} = ctx;
    const raw = positionals[1] ?? '';
    if (!/^#?\d+$/.test(raw)) return refuse('usage: split <issue-number>');
    const issue = parseInt(raw.replace(/^#/, ''), 10);
    const tracker = ctx.tracker();
    if (tracker.queue !== 'tracker') return refuse('drafts are filed as issues, and the backlog is a file');
    try {
      const parts = latestParts(parseAllEvents(ctx.stateStore.readEvents()), readDeclineRecord(join(projectRoot, config.paths.declined)), `issue-${issue}`);
      if (parts.length === 0) return refuse(`no parts are recorded for the latest decline of #${issue}`);
      const {filed, error} = fileDrafts(tracker, issue, parts);
      if (values.json) console.log(JSON.stringify({issue, filed}));
      else console.log(filed.length > 0 ? `Filed ${filed.map(n => `#${n}`).join(', ')} from #${issue}.` : `Filed nothing from #${issue}${error ? '' : ': every part has its draft'}.`);
      if (error) refuse(error);
    } catch (e) {
      refuse((e as Error).message);
    }
  },
};
