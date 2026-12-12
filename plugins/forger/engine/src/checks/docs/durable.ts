/**
 * The durable-page rules of the docs pack, pure over Markdown text: the
 * numbered pages and the reference pages hold no count word before a noun of a
 * list the page holds and no status of the work, and no long paragraph appears
 * word for word in two pages. Decision records, plans and generated pages are
 * not checked.
 */

import {proseBlocks, splitSentences} from './docs-readme';
import {README_OPINIONS} from './docs-readme';
import type {Finding} from '../waivers';

export const REPEATED_OPINION = 'docs.no-repeated-paragraphs';

/** The fewest words a paragraph needs before sharing it with another page is a finding. */
export const REPEAT_WORDS = 20;

const NUMBERED = /^docs\/\d{2}-[^/]+\.md$/;
const REFERENCE = /^docs\/reference\/[^/]+\.md$/;

/** Pages that must stay true without upkeep. */
export function isDurablePage(file: string): boolean {
  return NUMBERED.test(file) || REFERENCE.test(file);
}

/** Pages that own the status of the work and may state it. */
const STATUS_OWNERS = new Set(['docs/07-roadmap.md', 'docs/reference/adapters.md']);

const COUNT = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d+';
const NOUN =
  'layers|signals|steps|rules|checks|commands|pages|roles|statuses|kinds|forms|sections|stages|slots|packs|skills|flags|keys|rungs|questions|columns|rows|tables|fields|places|ways|parts|files|modes|levels|tiers|states|events|options|actions|hooks|gates|phases|pieces|tools|types|things';
const COUNT_NOUN = new RegExp(`\\b(?:${COUNT})\\s+(?:${NOUN})\\b`, 'gi');
const STATUS = /\bnot yet (?:proven|built|shipped|implemented|run|supported)\b|\b(?:un)?proven\b|\bnot (?:been )?proven\b|\bwork in progress\b|\bto be (?:built|decided)\b/gi;
/** A command in backticks beside the number is the source of the number. */
const COMMAND_SPAN = /`(?:forger|work\.ts|bun|gh|git|grep|ls|wc|cat)\s[^`]*`/g;
const MARK = 'COMMANDSPAN';

/** The count words and statuses in the prose of one durable page. */
export function checkDurablePage(file: string, text: string): Finding[] {
  if (!isDurablePage(file)) return [];
  const out: Finding[] = [];
  const at = (line: number, rule: string, detail: string): Finding => ({file, line, rule, opinion: README_OPINIONS.transient, detail});
  for (const block of proseBlocks(text.replace(COMMAND_SPAN, MARK))) {
    for (const sentence of splitSentences(block.text)) {
      const hasCommand = sentence.includes(MARK);
      if (!hasCommand) {
        for (const m of sentence.matchAll(COUNT_NOUN)) out.push(at(block.line, 'durable-count', `a count of a list the page holds: "${m[0]}"`));
      }
      if (!STATUS_OWNERS.has(file)) {
        for (const m of sentence.matchAll(STATUS)) out.push(at(block.line, 'durable-status', `a status of the work: "${m[0]}"`));
      }
    }
  }
  return out;
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Pages a paragraph may be shared between are all the current pages under docs/. */
export function isComparedPage(file: string): boolean {
  return file.startsWith('docs/') && file.endsWith('.md') && !/^docs\/(?:adr|archive)\//.test(file) && !/^docs\/plan-/.test(file) && !/(^|\/)fixtures\//.test(file);
}

/** A paragraph of at least REPEAT_WORDS words that two pages share word for word; reported on the later page. */
export function checkRepeated(pages: ReadonlyArray<{file: string; text: string}>): Finding[] {
  const first = new Map<string, {file: string; line: number}>();
  const out: Finding[] = [];
  for (const page of [...pages].sort((a, b) => a.file.localeCompare(b.file))) {
    if (!isComparedPage(page.file)) continue;
    const seen = new Set<string>();
    for (const block of proseBlocks(page.text)) {
      const key = norm(block.text);
      if (key.split(' ').length < REPEAT_WORDS || seen.has(key)) continue;
      seen.add(key);
      const home = first.get(key);
      if (!home) first.set(key, {file: page.file, line: block.line});
      else if (home.file !== page.file) {
        out.push({file: page.file, line: block.line, rule: 'repeated-paragraph', opinion: REPEATED_OPINION, detail: `the same paragraph as ${home.file}:${home.line}; keep it in one page and link to it`});
      }
    }
  }
  return out;
}
