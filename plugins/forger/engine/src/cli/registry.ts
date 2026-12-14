/**
 * Every CLI command, in the order the usage text lists them. The usage text is
 * generated from this list, so a command and its help cannot drift apart.
 */

import {approval} from './approval';
import {backlog} from './backlog';
import {catalogue} from './catalogue';
import {check} from './check';
import {contract} from './contract';
import {decline} from './decline';
import {deps} from './deps';
import {approve, decide, desk, sendBack} from './owner';
import {ticket} from './ticket';
import type {Command} from './command';
import {awaitEventCommand, events} from './events';
import {evalCommand} from './eval';
import {facts} from './facts';
import {halt, reset, resume, run, status, watch} from './loop';
import {handover} from './handover';
import {hook} from './hook';
import {intent} from './intent';
import {link, unlink} from './launcher';
import {measure} from './measure';
import {merge} from './merge';
import {migrate} from './migrate';
import {opinions, packs} from './packs';
import {pipeline} from './pipeline';
import {prBody} from './pr-body';
import {release} from './release';
import {retro} from './retro';
import {runLogged} from './run-logged';
import {screenshot} from './screenshot';
import {setup} from './setup';
import {skills} from './skills';
import {slice} from './slice';
import {split} from './split';
import {supervise} from './supervise';
import {orient, report} from './supervisor';
import {linkBlockersCommand} from './link-blockers';
import {recover} from './recover';
import {ui} from './ui';
import {verify} from './verify';
import {version} from './version/command';
import {verifyNote} from './verify-note';
import {critique} from './critique';
import {replay} from './replay';
import {gc, rebase, worktree} from './worktree';

export const COMMANDS: Command[] = [
  run,
  status,
  version,
  setup,
  link,
  unlink,
  migrate,
  packs,
  opinions,
  skills,
  pipeline,
  contract,
  evalCommand,
  check,
  catalogue,
  slice,
  intent,
  screenshot,
  ui,
  backlog,
  linkBlockersCommand,
  orient,
  report,
  desk,
  supervise,
  release,
  deps,
  facts,
  merge,
  verify,
  verifyNote,
  critique,
  replay,
  runLogged,
  decline,
  split,
  ticket,
  decide,
  approve,
  sendBack,
  prBody,
  worktree,
  gc,
  rebase,
  handover,
  approval,
  recover,
  events,
  awaitEventCommand,
  hook,
  measure,
  retro,
  reset,
  watch,
  resume,
  halt,
];

export function findCommand(name: string, commands: Command[] = COMMANDS): Command | undefined {
  return commands.find(c => c.name === name);
}

/** Edit distance between two short words. */
function editDistance(a: string, b: string): number {
  let prev = Array.from({length: b.length + 1}, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row.push(Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = row;
  }
  return prev[b.length] ?? 0;
}

/** The candidate closest to `name`, when one is within two edits; the first of equals wins. */
export function nearestName(name: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDistance = 3;
  for (const c of candidates) {
    const d = editDistance(name, c);
    if (d < bestDistance) {
      best = c;
      bestDistance = d;
    }
  }
  return best;
}

const FOOTER = `Only one runner works a repo at a time: a second run refuses while the
runner named in the lock file is alive.

Stopping behaviour:
  - Stops after N iterations (enforced per session)
  - Stops if no progress for maxStallIterations (stall detection)
  - Stops if the HALT file exists
  - Stops on maxConsecutiveFailures consecutive failures

Config: .forger/workloop.config.json in the consumer repo (see docs/reference/configuration.md).`;

export function renderHelp(commands: Command[] = COMMANDS): string {
  return `
work loop runner

Usage: forger <command> [flags], run from the consumer repo root.
The launcher is plugins/forger/bin/forger; forger link puts it on your path.
The long path, which every command file calls, is: bun <plugin>/bin/work.ts <command>

Commands:
${commands.map(c => c.help).join('\n')}

${FOOTER}
`;
}
