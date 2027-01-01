/**
 * The help a person reads: a short grouped overview, and one command's full
 * text on request. Each command's `help` stays the source the docs check reads;
 * this file only decides how it is shown.
 */

import type {ListedCommand} from '../command';

export type Group = 'start' | 'loop' | 'desk' | 'checks' | 'internal';

export const GROUPS: {id: Group; title: string}[] = [
  {id: 'start', title: 'Getting started'},
  {id: 'loop', title: 'Running the loop'},
  {id: 'desk', title: "The owner's desk"},
  {id: 'checks', title: 'Checks'},
  {id: 'internal', title: 'Called by the engine and its workers'},
];

/** Every command, in the order the overview lists it: by group, then as written here. */
export const OVERVIEW: {name: string; group: Group; summary: string}[] = [
  {name: 'setup', group: 'start', summary: 'Install forger into this repository'},
  {name: 'install', group: 'start', summary: 'Install or update every part of forger to one version'},
  {name: 'link', group: 'start', summary: 'Put the forger launcher on your path'},
  {name: 'unlink', group: 'start', summary: 'Take the launcher off your path'},
  {name: 'migrate', group: 'start', summary: "Move forger's files from the legacy layout"},
  {name: 'version', group: 'start', summary: 'Print the engine version'},
  {name: 'run', group: 'loop', summary: 'Run the loop for N iterations, or until done'},
  {name: 'status', group: 'loop', summary: 'Show the loop, its runner and its state'},
  {name: 'watch', group: 'loop', summary: 'Wait for the loop to need you'},
  {name: 'halt', group: 'loop', summary: 'Stop the loop and say why'},
  {name: 'resume', group: 'loop', summary: 'Clear a halt once its cause is handled'},
  {name: 'recover', group: 'loop', summary: 'Recover a halt whose fix is known'},
  {name: 'reset', group: 'loop', summary: 'Reset the state to start fresh'},
  {name: 'supervise', group: 'loop', summary: 'Keep several loops going and report'},
  {name: 'desk', group: 'desk', summary: 'List everything that waits for you'},
  {name: 'decide', group: 'desk', summary: 'Answer a question on a ticket'},
  {name: 'approve', group: 'desk', summary: 'Approve a ticket for the loop'},
  {name: 'send-back', group: 'desk', summary: 'Send a pull request back with a reason'},
  {name: 'release', group: 'desk', summary: 'Plan or cut a release'},
  {name: 'deps', group: 'desk', summary: 'Plan dependency updates'},
  {name: 'report', group: 'desk', summary: 'One report across loops'},
  {name: 'check', group: 'checks', summary: 'Run the checks of the installed packs'},
  {name: 'opinions', group: 'checks', summary: 'List the installed opinions and their checks'},
  {name: 'packs', group: 'checks', summary: 'List the opinion packs'},
  {name: 'skills', group: 'checks', summary: 'List the skills a stage can use'},
  {name: 'pipeline', group: 'checks', summary: 'Show the stages a ticket goes through'},
  {name: 'catalogue', group: 'checks', summary: 'Show or update the catalogue of what exists'},
  {name: 'eval', group: 'checks', summary: 'Test a skill against its slot'},
  {name: 'backlog', group: 'checks', summary: 'List workable tickets in order'},
  {name: 'orient', group: 'checks', summary: 'Say what a manager should do on arrival'},
  {name: 'measure', group: 'checks', summary: 'Measure the loop over recent iterations'},
  {name: 'retro', group: 'checks', summary: 'Record a rule the loop learned'},
  {name: 'contract', group: 'internal', summary: 'Check a stage contract'},
  {name: 'slice', group: 'internal', summary: 'Show the slices of a ticket'},
  {name: 'intent', group: 'internal', summary: 'Turn a request into an intent'},
  {name: 'screenshot', group: 'internal', summary: 'Capture the screens of a visual change'},
  {name: 'ui', group: 'internal', summary: 'Approve a recorded UI state'},
  {name: 'link-blockers', group: 'internal', summary: "Link an issue's blockers natively"},
  {name: 'facts', group: 'internal', summary: 'Gather the facts of an issue or pull request'},
  {name: 'merge', group: 'internal', summary: 'Merge a verified pull request'},
  {name: 'verify', group: 'internal', summary: "Verify a pull request's criteria"},
  {name: 'verify-note', group: 'internal', summary: "Record one criterion's verdict"},
  {name: 'critique', group: 'internal', summary: "Critique a pull request's visual change"},
  {name: 'intake', group: 'internal', summary: 'Answer a new issue with questions or a draft ticket'},
  {name: 'replay', group: 'internal', summary: 'Replay recorded requests or bad merges'},
  {name: 'run-logged', group: 'internal', summary: 'Run a command, keeping its output in a log'},
  {name: 'decline', group: 'internal', summary: 'Decline a ticket: blocked, too large or unclear'},
  {name: 'split', group: 'internal', summary: 'Split a ticket into parts'},
  {name: 'ticket', group: 'internal', summary: 'Show one ticket'},
  {name: 'pr-body', group: 'internal', summary: 'Check or fix a pull request body'},
  {name: 'worktree', group: 'internal', summary: "Make or remove a ticket's worktree"},
  {name: 'gc', group: 'internal', summary: 'Remove what merged tickets left behind'},
  {name: 'rebase', group: 'internal', summary: "Rebase a ticket's branch onto main"},
  {name: 'handover', group: 'internal', summary: 'Hand a pull request to a person'},
  {name: 'approval', group: 'internal', summary: 'Record an approval by a manager or supervisor'},
  {name: 'events', group: 'internal', summary: 'List the events of this run'},
  {name: 'await-event', group: 'internal', summary: 'Wait for the next event'},
  {name: 'hook', group: 'internal', summary: "The harness's tool-call hook"},
];

const WIDTH = 80;

/** Breaks a line at spaces so none passes `WIDTH`; continuations keep the line's indent plus `extra`. */
function wrap(line: string, extra = 2): string[] {
  if (line.length <= WIDTH) return [line];
  const indent = /^ */.exec(line)?.[0] ?? '';
  const out: string[] = [];
  let current = indent;
  let fresh = true;
  for (const word of line.trim().split(/\s+/)) {
    if (!fresh && current.length + 1 + word.length > WIDTH) {
      out.push(current);
      current = indent + ' '.repeat(extra) + word;
    } else {
      current += (fresh ? '' : ' ') + word;
    }
    fresh = false;
  }
  out.push(current);
  return out;
}

const LINK = 'https://github.com/diegoaltoworks/forger/blob/main/docs/reference/commands.md';

export function renderOverview(commands: ListedCommand[]): string {
  const lines = ['Usage: forger <command> [flags]', ''];
  for (const g of GROUPS) {
    const members = commands.filter(c => c.group === g.id);
    if (members.length === 0) continue;
    lines.push(`${g.title}:`);
    for (const c of members) lines.push(`  ${c.name.padEnd(14)}${c.summary}`);
    lines.push('');
  }
  lines.push('Run forger help <command> for its flags.', 'More: docs/reference/commands.md, or', LINK);
  return lines.join('\n');
}

/** One command: its usage line, its summary and its full text, wrapped. */
export function renderCommandHelp(c: ListedCommand): string {
  const dedented = c.help.split('\n').map(l => l.replace(/^ {2}/, ''));
  return [`Usage: forger ${c.name}${c.flags.length > 0 ? ' [flags]' : ''}`, '', c.summary, '', ...dedented.flatMap(l => wrap(l))].join('\n');
}
