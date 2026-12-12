import {existsSync} from 'fs';
import {join} from 'path';

import {baselineDrifts, diffPath, loadUiConfig} from '../../checks';
import {workerIdentity} from '../../loop';
import {deskBaselines, deskItem, deskOrder, formatDesk, untriagedIssues, type BaselineFact, type DeskItem} from '../../supervisor';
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

function untriaged(ctx: CommandContext, links: EvidenceLinks): DeskItem[] {
  const tracker = ctx.tracker();
  try {
    return untriagedIssues(tracker.tickets({state: 'open', limit: 1000}), links.issue);
  } catch {
    return [deskItem('tracker_unread', {question: 'The open issues with no label could not be read from the tracker', recommendation: 'look through the open issues yourself', because: 'the tracker read failed, so this list may be incomplete'})];
  }
}

export const desk: Command = {
  name: 'desk',
  needs: 'loop',
  flags: ['json'],
  help: `  desk [--json]    List everything that waits for the owner, each item with its evidence and the commands that
                   record each answer, a halt first, then pull requests, then questions; changes nothing and leaves the last-report marker where it is
                   (exit 1 when a worker runs the command)`,
  run(ctx) {
    if (workerIdentity(ctx.deps.env ?? process.env)) {
      console.error("desk: the desk is the owner's; a worker never reads it to answer it");
      process.exitCode = 1;
      return;
    }
    const links = evidenceLinks(ctx);
    const items = deskOrder([...deskWaiting(ctx, links), ...baselines(ctx.projectRoot), ...untriaged(ctx, links)]);
    console.log(ctx.values.json ? JSON.stringify({items}) : formatDesk(items));
  },
};
