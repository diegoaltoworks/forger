import {existsSync} from 'fs';
import {join} from 'path';

import {baselineDrifts, diffPath, loadUiConfig} from '../../checks';
import {issueOfTicket, workerIdentity} from '../../loop';
import {deskBaselines, deskItem, deskOrder, formatDesk, untriagedIssues, withSeverity, type BaselineFact, type DeskItem} from '../../supervisor';
import {BASELINE_MANIFEST, baselinePath} from '../../ui';
import type {Command, CommandContext} from '../command';
import {deskWaiting, evidenceLinks, type EvidenceLinks} from '../supervisor';

function baselines(root: string): DeskItem[] {
  if (!existsSync(join(root, BASELINE_MANIFEST))) return [];
  const present = (path: string): string | null => (existsSync(join(root, path)) ? path : null);
  try {
    const facts: BaselineFact[] = baselineDrifts(root, loadUiConfig(root))
      // A missing capture is not the owner's to approve: `ui approve` refuses without one.
      .filter(d => d.rule !== 'capture_missing')
      .map(d => ({
        state: d.state,
        how: d.rule === 'baseline_changed' ? 'changed' : 'missing',
        capture: present(d.file),
        baseline: present(baselinePath(d.file)),
        diff: d.rule === 'baseline_changed' ? present(diffPath(d.file)) : null,
      }));
    return deskBaselines(facts);
  } catch (e) {
    return [deskItem('baseline_unread', {question: `The screenshot baselines could not be read: ${(e as Error).message}`, recommendation: 'run `check ui` and fix what it reports', because: 'a changed screen may be missing from this list'})];
  }
}

/** The open issues with their labels, read once; `items` holds the untriaged ones, or says that the read failed. */
function openIssues(ctx: CommandContext, links: EvidenceLinks): {items: DeskItem[]; labels: Map<number, string[]>} {
  const tracker = ctx.tracker();
  try {
    const open = tracker.tickets({state: 'open', limit: 1000});
    return {items: untriagedIssues(open, links.issue), labels: new Map(open.map(i => [i.number, i.labels]))};
  } catch {
    const unread = deskItem('tracker_unread', {question: 'The open issues with no label could not be read from the tracker', recommendation: 'look through the open issues yourself', because: 'the tracker read failed, so this list may be incomplete'});
    return {items: [unread], labels: new Map()};
  }
}

/** The issues that some remaining ticket waits for. */
function awaitedIssues(ctx: CommandContext): Set<number> {
  const ids = ctx.backlog.blocked().flatMap(b => b.blockedBy.map(d => issueOfTicket(d.id)));
  return new Set(ids.filter((n): n is number => n !== null));
}

export const desk: Command = {
  name: 'desk',
  needs: 'loop',
  flags: ['json'],
  help: `  desk [--json]    List everything that waits for the owner, each item with its severity, its evidence and
                   the commands that record each answer, a halt first, then pull requests, then questions; changes nothing and leaves the last-report marker where it is
                   (exit 1 when a worker runs the command)`,
  run(ctx) {
    if (workerIdentity(ctx.deps.env ?? process.env)) {
      ctx.err("desk: the desk is the owner's; a worker never reads it to answer it");
      ctx.setExitCode(1);
      return;
    }
    const links = evidenceLinks(ctx);
    const open = openIssues(ctx, links);
    const found = [...deskWaiting(ctx, links), ...baselines(ctx.projectRoot), ...open.items];
    const items = deskOrder(withSeverity(found, open.labels, awaitedIssues(ctx)));
    ctx.out(ctx.values.json ? JSON.stringify({items}) : formatDesk(items));
  },
};
