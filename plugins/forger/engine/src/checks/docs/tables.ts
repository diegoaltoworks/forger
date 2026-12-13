/**
 * The tables of the reference pages against the files the plugin ships: each
 * check opinion of a pack, each command file and each skill folder has its
 * place on its page. Pure: the caller hands in what ships.
 */

import {splitFences} from './docs-content';
import type {Finding} from '../waivers';

export const PACKS_PAGE = 'docs/08-opinion-packs.md';
export const COMMANDS_PAGE = 'docs/reference/commands.md';
export const SKILLS_PAGE = 'docs/reference/skill-slots.md';
export const PACK_TABLE_OPINION = 'docs.pack-opinions-listed';
export const COMMAND_ROWS_OPINION = 'docs.command-rows';
export const SKILLS_NAMED_OPINION = 'docs.skills-named';

/** A shipped pack and the ids of its opinions that have a check. */
export interface PackFacts {
  id: string;
  checks: string[];
}

const HEADING = /^(#{1,6})\s+(.*?)\s*$/;
const span = (id: string): string => `\`${id}\``;

/** The rows of the pack's section, the heading `The <id> pack` down to the next heading of its level or higher. */
function packRows(lines: string[], pack: string): {line: number; rows: string} | null {
  let start = -1;
  let level = 0;
  let rows = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const h = HEADING.exec(line);
    const [, hashes = '', title = ''] = h ?? [];
    if (h && start >= 0 && hashes.length <= level) break;
    if (h && start < 0 && title.toLowerCase() === `the ${pack} pack`) {
      start = i;
      level = hashes.length;
    } else if (start >= 0 && line.startsWith('|')) rows += `${line}\n`;
  }
  return start < 0 ? null : {line: start + 1, rows};
}

/** A check opinion of a pack that the pack's section of the packs page has in no table row. A pack with no section is not read. */
export function checkPackTables(file: string, text: string, packs: readonly PackFacts[]): Finding[] {
  const lines = splitFences(text).prose;
  const out: Finding[] = [];
  for (const pack of packs) {
    const section = packRows(lines, pack.id);
    if (!section) continue;
    for (const id of pack.checks) {
      if (!section.rows.includes(span(id))) out.push({file, line: section.line, rule: 'pack-opinion-missing', opinion: PACK_TABLE_OPINION, detail: `the "${pack.id}" pack has the check opinion ${id}, which no row of its table names`});
    }
  }
  return out;
}

/** A command file (by name, without `.md`) whose `/forger:<name>` heads no row of a table. */
export function checkCommandRows(file: string, text: string, commands: readonly string[]): Finding[] {
  const cells = new Set<string>();
  for (const line of splitFences(text).prose) {
    const m = /^\|\s*`(\/forger:[a-z][a-z0-9-]*)`\s*\|/.exec(line);
    if (m?.[1] !== undefined) cells.add(m[1]);
  }
  return commands
    .filter(name => !cells.has(`/forger:${name}`))
    .map(name => ({file, line: 1, rule: 'command-row-missing', opinion: COMMAND_ROWS_OPINION, detail: `the command file ${name}.md has no row for \`/forger:${name}\``}));
}

/** A skill folder (by name) the page does not name in backticks. */
export function checkSkillsNamed(file: string, text: string, skills: readonly string[]): Finding[] {
  const prose = splitFences(text).prose.join('\n');
  return skills
    .filter(name => !prose.includes(span(name)))
    .map(name => ({file, line: 1, rule: 'skill-not-named', opinion: SKILLS_NAMED_OPINION, detail: `the shipped skill "${name}" is not named on the page`}));
}
