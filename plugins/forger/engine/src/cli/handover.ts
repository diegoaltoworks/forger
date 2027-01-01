import {handedOver, handOver, issueNumber, nextMove, openLabel, parseCriteria, readAllVerdicts, readVerdicts, verdictsHome} from '../loop';
import type {Command} from './command';

export const handover: Command = {
  name: 'handover',
  needs: 'config',
  flags: ['json', 'pr', 'list'],
  help: `  handover --pr N [--json] | handover --list [--json]
                   After a verify that did not pass: say the next move (fix and verify again while
                   rounds remain, then label the issue needs-human and comment the criteria at fault;
                   exit 1 on a hand-over). --list reports the tickets handed over`,
  run(ctx) {
    const {values, config, projectRoot} = ctx;
    const dir = verdictsHome(ctx.run(), projectRoot, config.paths.verdicts);
    const max = config.limits.maxVerifyRounds;
    const json = !!values.json;

    if (values.list) {
      const list = handedOver(readAllVerdicts(dir), max);
      ctx.out(
        json
          ? JSON.stringify(list)
          : list.length === 0
            ? 'No tickets handed over.'
            : list.map(h => `${h.ticket} (PR #${h.pr}, ${h.rounds} rounds): ${h.open.map(openLabel).join(', ')}`).join('\n')
      );
      return;
    }

    const pr = parseInt((values.pr as string | undefined) ?? '', 10);
    if (Number.isNaN(pr)) {
      ctx.err('Usage: handover --pr N [--json] | handover --list [--json]');
      ctx.setExitCode(1);
      return;
    }
    const records = readVerdicts(dir, pr);
    const move = nextMove(records, max);
    let handed: string | null = null;
    if (move.move === 'hand_over') {
      try {
        const h = handedOver(records, max)[0];
        if (h === undefined) throw new Error('nothing is handed over');
        const texts: Record<string, string> = {};
        const issue = issueNumber(h.ticket);
        const tracker = ctx.tracker();
        if (tracker.queue === 'tracker' && issue !== null) {
          for (const c of parseCriteria(tracker.text(issue))) texts[c.id] = c.text;
        }
        handed = handOver(tracker, h, texts, config.tracker.label);
      } catch (e) {
        ctx.err(`handover: ${(e as Error).message}`);
        ctx.setExitCode(1);
        return;
      }
      ctx.setExitCode(1);
    }
    ctx.out(json ? JSON.stringify({pr, ...move, handed_over: handed}) : handed ? `PR #${pr}: ${handed}` : `PR #${pr}: ${move.move}`);
  },
};
