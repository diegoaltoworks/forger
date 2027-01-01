import {existsSync, readFileSync} from 'fs';
import {randomUUID} from 'crypto';
import {homedir} from 'os';
import {join} from 'path';

import {agentFor, execCapture, findHarness, sandboxFor, sandboxSite} from '../../adapters';
import {resolveModel} from '../../config';
import {loopRootOf, parseAllEvents, postable, verifierTier} from '../../loop';
import {resolveSkills} from '../../packs';
import {onGithubTracker} from '../../tracker';
import type {Command, CommandContext} from '../command';
import {countedAgent} from '../spend';
import {intake} from './run';

/** The triage step the project maps to a file, else forger's own. */
function triageMethod(ctx: CommandContext): string {
  const env = {projectRoot: ctx.projectRoot, roots: [...ctx.collectionRoots(), ctx.pluginRoot], pluginRoot: ctx.pluginRoot};
  const slot = resolveSkills(ctx.config.skills, ctx.installedSkills(), env).slots.find(s => s.slot === 'triage');
  // The session runs no skill, so only a step held in a file can reach it.
  const path = slot?.invoke === 'file' && slot.path && existsSync(slot.path) ? slot.path : join(ctx.pluginRoot, 'skills/triage/SKILL.md');
  return readFileSync(path, 'utf-8').replace(/^---\n[\s\S]*?\n---\n/, '');
}

export const intakeCommand: Command = {
  name: 'intake',
  needs: 'config',
  flags: ['json', 'issue'],
  help: `  intake --issue N [--json]
                   Answer one GitHub issue with one comment: questions when it is unclear, else a draft ticket.
                   A session that can only read a checkout of the base branch drafts the answer; the engine
                   posts it. An issue that may start (opened by a trusted account, or approved by one with a
                   comment whose first line is "forger: start") gets the ticket sections below its text and the
                   intake label. intake.daily_replies caps the replies to people who are not trusted`,
  async run(ctx) {
    const {values, config, projectRoot} = ctx;
    const raw = String(values.issue ?? '');
    if (!/^[1-9]\d*$/.test(raw)) {
      ctx.err('Usage: intake --issue N [--json]');
      ctx.setExitCode(1);
      return;
    }
    try {
      const harness = findHarness(config.harness);
      const tracker = ctx.tracker();
      if (!onGithubTracker(config) || tracker.queue !== 'tracker') throw new Error('intake needs a backlog in GitHub issues');
      if (!harness.noWrite) throw new Error(`the ${harness.id} harness cannot start a session that only reads, so intake does not run it`);
      const run = ctx.run();
      const root = loopRootOf(run, projectRoot);
      const tier = verifierTier(config);
      const agent = ctx.deps.agent ?? agentFor(harness, config.model_prices, sandboxFor(config.sandbox, execCapture(projectRoot), sandboxSite(config, projectRoot, ctx.pluginRoot)));
      const result = await intake(
        {
          run,
          capture: ctx.capture(),
          tracker,
          agent: countedAgent(ctx, agent),
          config,
          method: triageMethod(ctx),
          tmpDir: join(root, config.paths.tmp),
          tier,
          model: resolveModel(tier.model, config.models),
          now: ctx.deps.now ?? Date.now,
          newSessionId: () => randomUUID(),
          events: () => parseAllEvents(ctx.stateStore.readEvents()),
          postable: text => postable(text, projectRoot, homedir()),
        },
        Number(raw)
      );
      ctx.out(values.json ? JSON.stringify(result) : `#${result.issue}: ${result.action}, ${result.reason}`);
    } catch (e) {
      ctx.err(`intake: ${(e as Error).message}`);
      ctx.setExitCode(1);
    }
  },
};
