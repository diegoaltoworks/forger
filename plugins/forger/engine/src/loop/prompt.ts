/**
 * The per-iteration prompt handed to the headless worker. Pure: given the
 * config and the run state it produces a deterministic string, so a test can
 * assert it names the right worker command, base branch, gates and tracker.
 */

import type {WorkloopConfig} from '../config';
import {workerBacklogText, workerChangesText} from '../tracker';

/**
 * The engine owns the order (ADR 0008): the worker is told which ticket to
 * build and may decline it, never choose another.
 */
function pickClause(pick: string | null): string {
  if (pick === null) {
    return 'There is no workable ticket. Do not look for one: signal stop with the reason "no actionable tasks"';
  }
  return `Build ticket \`${pick}\` (the engine's pick) and no other. Read it, then build it or decline it: if it is blocked, too large or unclear, signal stop and say why`;
}

/**
 * A worker that shares the loop with others builds in its own worktree, on
 * a branch the engine made, and stays current with a command (ADR 0011).
 */
function worktreeSection(config: WorkloopConfig, pick: string): string {
  return [
    '## Your worktree',
    `- You are already in your own worktree, on the branch \`feat/${pick}\` made from ${config.base_branch}. Do not create or switch branches, and never touch another checkout.`,
    `- Before you push, run \`bun plugins/forger/bin/work.ts rebase --ticket ${pick} --json\`. On \`conflict\` resolve it by hand, once, re-run the gates and push; if it still conflicts, stop and say so.`,
    '- When a type check names files that no longer exist, clear the generated type caches and run it again.',
  ].join('\n');
}

/** The worker learns its deadline here and in FORGER_DEADLINE, so it can push before it is signalled. */
function deadlineLine(deadline: Date, graceSeconds: number): string {
  return `- Deadline: ${deadline.toISOString()} (also in the FORGER_DEADLINE environment variable). The engine signals you then and ends your process group ${graceSeconds}s later. Check it before any long wait, and push as soon as the gates are green. When it is near and your pull request is open with no failed check, end with <process>stop deadline</process> in place of a plain stop: the engine verifies and merges it later.`;
}

/** Names the design direction file in the prompt of a `ui` ticket, so each worker reads it and guesses no look. */
export function directionSection(direction: {path: string; headings: string[]} | null): string {
  if (direction === null) return '';
  const sections = direction.headings.length > 0 ? ` Its sections: ${direction.headings.join(', ')}.` : '';
  return [
    '## Design direction',
    `- Read \`${direction.path}\` before you change a screen. It holds the colours, the type and the reasons for the look.${sections}`,
    '- Do not add a correction or a reason of your own to it. It records only what the owner said, in the owner\'s words.',
  ].join('\n');
}

export function buildPrompt(
  config: WorkloopConfig,
  iteration: number,
  completedTasks: string[],
  pick: string | null,
  inWorktree = false,
  deadline?: Date,
  probeSection = ''
): string {
  const completed = completedTasks.join(', ') || 'none';
  const gatesClause = config.gates ? ` (\`${config.gates}\`)` : '';
  const changes = workerChangesText(config);

  return `Execute the /${config.worker_command} command. This is iteration ${iteration} of the automated workflow.

## Context
- Previous completed tasks: ${completed}
- Check ${config.paths.state} for full iteration history
- Follow ${config.paths.process} workflow strictly${deadline ? `\n${deadlineLine(deadline, config.limits.killGraceSeconds)}` : ''}

## Requirements
1. Read the inbox for human instructions FIRST
2. ${pickClause(pick)}
3. Run all quality gates${gatesClause}
4. Create ONE PR with ALL changes (${changes})
5. Stop at the pull request open against ${config.base_branch} with the gates green. Do not verify or merge it: the engine does both after you exit

${workerBacklogText(config)}
${inWorktree && pick ? `\n${worktreeSection(config, pick)}\n` : ''}${probeSection ? `\n${probeSection}\n` : ''}
## IMPORTANT: Commit Rules
- Bundle EVERYTHING in one feat: PR (code + tests + docs + state updates)
- Do NOT create separate chore: or docs: commits

## Completion Signals

End your response with exactly one:

1. **<process>complete</process>** - work done successfully, continue to next iteration
2. **<process>stop</process>** - cannot proceed (blocked, no work, needs human input)

If you signal stop, explain WHY (e.g., "blocked: needs API keys", "no actionable tasks").
`;
}
