import {existsSync, readFileSync} from 'fs';
import {join} from 'path';

import {parseFootprint} from '../backlog';
import {globToRegExp} from '../checks';
import {forgerPath} from '../config';
import {LOCK_PATH, loadPresets, parseLock} from '../packs';
import {loadDefinition, loadFlavour, loadOverlay, issueOfTicket, NO_TICKET, resolvePipeline, storedPlan, renderMermaid, type PipelinePlan, type StoredPlan, type TicketFacts} from '../pipeline';
import {quote} from '../tracker';
import {parseUiConfig, UI_PATH} from '../ui';
import type {Command, CommandContext} from './command';

function ticketFacts(ctx: CommandContext, issue: number): TicketFacts {
  const data = ctx.tracker().facts(issue);
  return {
    id: `issue-${issue}`,
    labels: data.labels,
    paths: parseFootprint(data.body)?.paths ?? [],
    packs: [],
  };
}

function installedPacks(ctx: CommandContext): string[] {
  const lock = forgerPath(ctx.projectRoot, LOCK_PATH);
  return existsSync(lock) ? parseLock(readFileSync(lock, 'utf-8')).packs.map(p => p.id) : [];
}

/** What the branch changes, committed or not; nothing when git cannot say. */
function changedPaths(ctx: CommandContext): string[] {
  try {
    const run = ctx.run();
    const out = [run(`git diff --name-only --merge-base ${quote(`origin/${ctx.config.base_branch}`)}`), run('git ls-files --others --exclude-standard')];
    return out.join('\n').split('\n').map(l => l.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/** Whether one of the paths is a UI file by the globs `ui.json` declares. */
function touchesScreen(ctx: CommandContext, paths: string[]): boolean {
  const file = join(ctx.projectRoot, UI_PATH);
  if (!existsSync(file)) return false;
  const globs = parseUiConfig(readFileSync(file, 'utf-8')).paths.map(globToRegExp);
  return paths.some(p => globs.some(g => g.test(p)));
}

/** The plan for one ticket, or for a ticket with no labels and no paths when `issue` is null. */
function planFor(ctx: CommandContext, issue: number | null, changed: () => string[] = () => []): PipelinePlan {
  const {config, pluginRoot, projectRoot} = ctx;
  const facts = issue === null ? NO_TICKET : ticketFacts(ctx, issue);
  const packs = installedPacks(ctx);
  const screen = packs.includes('ui') && touchesScreen(ctx, [...facts.paths, ...changed()]);
  const ticket = {...facts, packs, screen};
  return resolvePipeline(loadDefinition(pluginRoot), loadOverlay(forgerPath(projectRoot, '.forger')), loadFlavour(pluginRoot, forgerPath(projectRoot, '.forger'), config.flavour), config.skills, ctx.installedSkills(), ticket, {
    projectRoot,
    roots: [...ctx.collectionRoots(), pluginRoot],
    pluginRoot,
    presets: loadPresets(pluginRoot),
  });
}

/** What the loop stores with a run: the plan for the ticket's issue, or null when it cannot be resolved. */
export function storedPlanFor(ctx: CommandContext, ticket: string | null): StoredPlan | null {
  try {
    return storedPlan(planFor(ctx, issueOfTicket(ticket)));
  } catch {
    return null;
  }
}

function formatPlan(plan: PipelinePlan): string {
  const lines: string[] = [`flavour ${plan.flavour}`];
  for (const s of plan.stages) {
    lines.push(`${s.id} (${s.command}) -> gate: ${s.gate}`);
    for (const slot of s.slots) lines.push(`  ${slot.slot}${slot.on ? ` on ${slot.on}` : ''}: ${slot.invoke} ${slot.target ?? '-'} (${slot.reason})`);
    for (const k of s.skipped) lines.push(`  ${k.slot}: skipped (${k.reason})`);
  }
  if (plan.disabled.length > 0) lines.push(`disabled: ${plan.disabled.join(', ')}`);
  for (const p of plan.problems) lines.push(`! ${p}`);
  return lines.join('\n');
}

export const pipeline: Command = {
  name: 'pipeline',
  needs: 'config',
  flags: ['json', 'issue', 'stage', 'mermaid'],
  help: `  pipeline [--issue N] [--stage ID] [--json | --mermaid]
                   Resolve the pipeline for a ticket: each stage, the slots it runs, the skill,
                   file or built-in step chosen for each and why, and the gate after it;
                   without --issue the ticket has no labels and no paths;
                   --mermaid prints the resolved pipeline as a flowchart`,
  run(ctx) {
    const {values} = ctx;
    try {
      if (values.mermaid && values.json) throw new Error('--mermaid and --json cannot be used together');
      const issueArg = values.issue as string | undefined;
      const issue = issueArg === undefined ? null : Number(issueArg);
      if (issue !== null && !Number.isInteger(issue)) throw new Error(`--issue must be an issue number, got "${issueArg}"`);
      const plan = planFor(ctx, issue, issue === null ? undefined : () => changedPaths(ctx));
      const stage = values.stage as string | undefined;
      if (stage !== undefined) {
        if (!plan.stages.some(s => s.id === stage)) throw new Error(`no stage "${stage}" in the pipeline: ${plan.stages.map(s => s.id).join(', ')}`);
        plan.stages = plan.stages.filter(s => s.id === stage);
      }
      ctx.out(values.json ? JSON.stringify(plan) : values.mermaid ? renderMermaid(plan) : formatPlan(plan));
      if (plan.problems.length > 0) ctx.setExitCode(1);
    } catch (e) {
      ctx.err(`pipeline: ${(e as Error).message}`);
      ctx.setExitCode(1);
    }
  },
};
