/**
 * The reference rules: what a page says about the engine's commands and the
 * config must be what the help text and the config type say. Pure: the caller
 * hands in the help text per command and the config keys.
 */

import {splitFences} from './docs-content';
import type {Finding} from '../waivers';

export const COMMANDS_OPINION = 'docs.commands-exist';
export const CONFIG_KEYS_OPINION = 'docs.config-keys';
export const CONFIG_PAGE = 'docs/reference/configuration.md';

/** The engine's command names with their lines of help text. */
export type CommandHelp = Readonly<Record<string, string>>;

const SPAN = /`([^`\n]+)`/g;
const ENGINE_COMMAND = /(?:^|[\s/])(?:forger|work\.ts)\s+([a-z][a-z-]*)(?=\s|$)(.*)$/;
const FLAG = /(?<![\w-])--([a-z][a-z0-9-]*)/g;
const ALWAYS = new Set(['help']);

const hasFlag = (help: string, flag: string): boolean => new RegExp(`(?<![\\w-])--${flag}(?![\\w-])`).test(help);

/** An engine command a page names in backticks that has no help text, or a flag after it that its help text does not list. */
export function checkCommandMentions(file: string, text: string, help: CommandHelp): Finding[] {
  const out: Finding[] = [];
  splitFences(text).prose.forEach((line, i) => {
    for (const span of line.matchAll(SPAN)) {
      const m = ENGINE_COMMAND.exec(span[1] ?? '');
      if (!m) continue;
      const [, command = '', rest = ''] = m;
      const at = {file, line: i + 1, opinion: COMMANDS_OPINION};
      if (!Object.hasOwn(help, command)) {
        out.push({...at, rule: 'unknown-command', detail: `\`${span[1]}\` names the command "${command}", which the help text does not list`});
        continue;
      }
      for (const f of rest.matchAll(FLAG)) {
        const flag = f[1] ?? '';
        if (!ALWAYS.has(flag) && !hasFlag(help[command] ?? '', flag)) out.push({...at, rule: 'unknown-flag', detail: `\`${span[1]}\` names the flag --${flag}, which the help of "${command}" does not list`});
      }
    }
  });
  return out;
}

/** The top-level key a table row documents: its first code span, up to the first dot. */
function rowKey(line: string): string | null {
  const m = /^\|\s*`([a-z_]+)(?:\.[^`]*)?`/.exec(line);
  return m?.[1] ?? null;
}

/** The config keys the configuration page's table lacks, and the rows that name a key the config does not have. */
export function checkConfigKeys(file: string, text: string, keys: readonly string[]): Finding[] {
  const lines = text.split('\n');
  const head = lines.findIndex(l => /^\|\s*Field\s*\|/.test(l));
  if (head < 0) return [{file, line: 1, rule: 'config-key-missing', opinion: CONFIG_KEYS_OPINION, detail: 'the page has no table headed "Field" to compare with the config keys'}];
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (let i = head + 1; i < lines.length && (lines[i] ?? '').startsWith('|'); i++) {
    const key = rowKey(lines[i] ?? '');
    if (key === null) continue;
    seen.add(key);
    if (!keys.includes(key)) out.push({file, line: i + 1, rule: 'config-key-unknown', opinion: CONFIG_KEYS_OPINION, detail: `the table has a row for "${key}", which the config type has no key for`});
  }
  for (const key of keys) if (!seen.has(key)) out.push({file, line: head + 1, rule: 'config-key-missing', opinion: CONFIG_KEYS_OPINION, detail: `the config key "${key}" has no row in the table`});
  return out;
}
