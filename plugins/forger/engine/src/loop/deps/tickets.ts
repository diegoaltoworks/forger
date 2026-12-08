/**
 * The tickets a dependency plan becomes, as pure decisions: one for every patch
 * and minor bump together, one for each major, which of them an open ticket
 * already holds, and which wait for a later run.
 */

import type {TicketSummary} from '../../ports';
import {supersededBy, type BotBump} from './bot-prs';
import type {DependencyPlan, Move} from './plan';
import {parseSemver} from './version';

export const DEPS_LABEL = 'dependencies';

export const DEPS_LABEL_SPEC = {name: DEPS_LABEL, color: '0366d6', description: 'Dependency upkeep, filed by deps --file'};

/** An open ticket is recognised by its title, which every tracker kind keeps as written. */
const COMBINED_TITLE = 'Update dependencies: patch and minor bumps';

export const majorPrefix = (name: string): string => `Update ${name} to major `;

export type PlannedTicket = {title: string} & ({kind: 'combined'; bumps: Move[]} | {kind: 'major'; move: Move});

export interface TicketPlan {
  file: PlannedTicket[];
  /** What an open ticket already covers. */
  held: {title: string; by: number}[];
  /** Past the cap. */
  waiting: string[];
}

/** The most major versions any package using it is behind. */
function behind(move: Move): number {
  const target = parseSemver(move.target)!.major;
  return Math.max(...move.in.map(u => target - parseSemver(u.version)!.major));
}

export function planTickets(plan: Pick<DependencyPlan, 'bumps' | 'majors'>, open: TicketSummary[], max: number): TicketPlan {
  const result: TicketPlan = {file: [], held: [], waiting: []};
  const consider = (ticket: PlannedTicket, holder: TicketSummary | undefined): void => {
    if (holder) result.held.push({title: ticket.title, by: holder.number});
    else if (result.file.length < max) result.file.push(ticket);
    else result.waiting.push(ticket.title);
  };
  if (plan.bumps.length > 0) {
    consider({kind: 'combined', title: COMBINED_TITLE, bumps: plan.bumps}, open.find(t => t.title === COMBINED_TITLE));
  }
  for (const move of [...plan.majors].sort((a, b) => behind(b) - behind(a) || a.name.localeCompare(b.name))) {
    const title = `${majorPrefix(move.name)}${parseSemver(move.target)!.major}`;
    consider({kind: 'major', title, move}, open.find(t => t.title.startsWith(majorPrefix(move.name))));
  }
  return result;
}

const lines = (move: Move): string[] => {
  const fixes = move.advisories ? `, fixes advisory ${move.advisories.join(', ')}` : '';
  return move.in.map(u => `- \`${move.name}\` ${u.version} -> ${move.target} in \`${u.dir}\`${fixes}`);
};

function body(opening: string, listed: string[], superseded: BotBump[], acceptance: string[]): string {
  const criteria = [...acceptance, 'Gates green'].map(c => `- [ ] ${c}`);
  const prs = superseded.map(p => `- #${p.pr} \`${p.name}\` to ${p.to}`).join('\n');
  return [opening, '## Bumps', listed.join('\n'), ...(prs ? ['## Supersedes', prs] : []), '## Acceptance', criteria.join('\n'), '## Merge', 'when green'].join('\n\n') + '\n';
}

export function combinedBody(bumps: Move[], audit: string | null, bots: BotBump[] = []): string {
  const acceptance = ['`deps --plan --json` exits 0 and its `bumps` list no dependency from Bumps with a version in use below the target named there'];
  // A command is read as one only with a space in it.
  if (audit !== null) acceptance.push(`\`${/\s/.test(audit) ? audit : `sh -c ${audit}`}\` exits 0`);
  return body('Move each dependency below to its target, in the range its package.json declares. Filed by `deps --file`.', bumps.flatMap(lines), supersededBy(bumps, bots), acceptance);
}

export function majorBody(move: Move, notes: string | null, bots: BotBump[] = []): string {
  const opening = [
    `Move \`${move.name}\` to ${move.target}, a new major version. Filed by \`deps --file\`.`,
    `Release notes: ${notes ?? 'the registry gives no link'}`,
    'If something blocks the upgrade, decline the ticket and name what blocks it.',
  ].join('\n\n');
  // The name is quoted after "reports", where `check ticket` reads it as data and not as a subjective word.
  return body(opening, lines(move), supersededBy([move], bots), [
    `\`deps --plan --json\` exits 0 and reports no "${move.name}" with a version in use below ${move.target}, under \`bumps\` or \`majors\``,
  ]);
}
