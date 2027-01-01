import {existsSync, readFileSync} from 'fs';
import {dirname, join} from 'path';
import {randomUUID} from 'crypto';

import {countedAgent} from './spend';
import {agentFor, execCapture, findHarness, sandboxFor, sandboxSite} from '../adapters';
import {resolveModel, forgerPath} from '../config';
import {critiquePr, DEFAULT_THRESHOLD, isSeverity, type CritiqueResult} from '../critique';
import {loopRootOf, verifierTier} from '../loop';
import {CRITIQUE_SEVERITIES} from '../pipeline';
import {filedLabels} from '../tracker';
import {parseUiConfig, UI_PATH} from '../ui';
import type {Command, CommandContext} from './command';

function visualPaths(ctx: CommandContext): string[] {
  const path = forgerPath(ctx.projectRoot, UI_PATH);
  return existsSync(path) ? parseUiConfig(readFileSync(path, 'utf-8')).paths : [];
}

function format(r: CritiqueResult): string {
  if (r.status === 'skipped') return `PR #${r.pr}: no critique, ${r.reason}`;
  if (r.status === 'invalid') return `PR #${r.pr}: the critic's answer broke its contract twice:\n${r.problems.map(p => `  ${p}`).join('\n')}`;
  return [
    `PR #${r.pr} at ${r.head.slice(0, 7)}: critiqued`,
    ...(r.compared ? [] : ['  nothing to compare: no capture changed, and no new screen has an approved frame']),
    ...r.dimensions.map(d => `  ${d.name}: ${d.closer === 'neither' ? 'neither version' : `the version ${d.closer}`} is closer - ${d.reason}`),
    ...r.filed.map(f => `  filed ${f.ticket} (${f.severity}, ${f.dimension}): ${f.title}`),
    ...r.reported.map(f => `  reported (${f.severity}, ${f.dimension}): ${f.title}`),
  ].join('\n');
}

export const critique: Command = {
  name: 'critique',
  needs: 'config',
  flags: ['json', 'pr', 'threshold', 'force'],
  help: `  critique --pr N [--threshold high|medium|low] [--force] [--json]
                   After a change the audience sees (a ui path or a capture in the diff; --force skips that test),
                   run a fresh-context critic on the PR's head against the verbatim brief in the plan doc. It says which of
                   the version before (or, for a new screen, the approved frame) and the version after is closer to the
                   brief on feel, readability, feedback and fidelity, asked twice with the order swapped. A dimension
                   that got worse is a finding; with nothing to compare, the critic lists the findings. Each finding at
                   or above the threshold (default ${DEFAULT_THRESHOLD}) is filed as a ticket; the rest are reported.
                   Never blocks a merge`,
  async run(ctx) {
    const {values, config, projectRoot} = ctx;
    const pr = parseInt((values.pr as string | undefined) ?? '', 10);
    const threshold = (values.threshold as string | undefined) ?? DEFAULT_THRESHOLD;
    if (Number.isNaN(pr) || !isSeverity(threshold)) {
      ctx.err(`Usage: critique --pr N [--threshold ${CRITIQUE_SEVERITIES.join('|')}] [--force] [--json]`);
      ctx.setExitCode(1);
      return;
    }
    try {
      const tier = verifierTier(config);
      const tracker = ctx.tracker();
      const result = await critiquePr(
        ctx.run(),
        countedAgent(ctx, ctx.deps.agent ?? agentFor(findHarness(config.harness), config.model_prices, sandboxFor(config.sandbox, execCapture(ctx.projectRoot), sandboxSite(config, ctx.projectRoot, ctx.pluginRoot)))),
        {ticketText: n => tracker.facts(n).body, fileTicket: (title, body) => tracker.apply({kind: 'file', title, body, labels: filedLabels(tracker.queue, config.tracker.label)}).trim()},
        {
          pr,
          force: Boolean(values.force),
          threshold,
          visualPaths: visualPaths(ctx),
          recordsDir: join(loopRootOf(ctx.run(), projectRoot), dirname(config.paths.verdicts), 'critiques'),
          tmpDir: join(loopRootOf(ctx.run(), projectRoot), config.paths.tmp),
          tier,
          model: resolveModel(tier.model, config.models),
          critiqueCommand: 'forger:critique',
          pluginRoot: ctx.pluginRoot,
          timeoutMinutes: config.limits.timeoutMinutes,
          killGraceSeconds: config.limits.killGraceSeconds,
          newSessionId: () => randomUUID(),
        }
      );
      if (result.status === 'invalid') ctx.setExitCode(1);
      ctx.out(values.json ? JSON.stringify(result) : format(result));
    } catch (e) {
      ctx.err(`critique: ${(e as Error).message}`);
      ctx.setExitCode(1);
    }
  },
};
