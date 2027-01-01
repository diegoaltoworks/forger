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
import type {Command, ListedCommand} from './command';
import {OVERVIEW, renderOverview} from './help';
import {awaitEventCommand, events} from './events';
import {evalCommand} from './eval';
import {facts} from './facts';
import {halt, reset, resume, run, status, watch} from './loop';
import {handover} from './handover';
import {hook} from './hook';
import {intakeCommand} from './intake';
import {intent} from './intent';
import {install, link, unlink} from './launcher';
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

const DECLARED: Command[] = [
  run,
  status,
  version,
  setup,
  link,
  unlink,
  install,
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
  intakeCommand,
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

/** The declared commands with their summary and group, in the order of the overview. */
export const COMMANDS: ListedCommand[] = OVERVIEW.map(({name, group, summary}) => {
  const declared = DECLARED.find(c => c.name === name);
  if (!declared) throw new Error(`the overview lists ${name}, which is not a command`);
  return {...declared, group, summary};
});

export function findCommand(name: string, commands: ListedCommand[] = COMMANDS): ListedCommand | undefined {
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

export function renderHelp(commands: ListedCommand[] = COMMANDS): string {
  return renderOverview(commands);
}
