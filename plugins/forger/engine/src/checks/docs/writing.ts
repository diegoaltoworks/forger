/**
 * The writing warnings for a ticket or pull request body, as pure functions.
 * Sentences are read and limited as in the README rule; nothing here fails a
 * check.
 */

import {proseBlocks, SENTENCE_LIMITS, splitSentences, wordCount, quote} from './docs-readme';

const REFERENCE = String.raw`(?:#(?:\d+|<n>)|[\w.-]+\/[\w.-]+#\d+|https?:\/\/\S+\/issues\/\d+)`;
/** A line that only closes issues; a template's unfilled number counts. */
const CLOSING = new RegExp(String.raw`^(?:(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+${REFERENCE}[\s.,]*)+$`, 'i');
const HTML_TAG = /^<\/?(?:br|details|div|img|p|summary)(?:\s+[\w-]+="[^"]*")*\s*\/?>$/i;
const PLACEHOLDER = /^(?:<[^<>]*(?:<[^<>]*>[^<>]*)*>|(?:TODO|TBD|FIXME)\b.*|\.{3})$/i;
const COMMAND_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(?:\$\s|`[^`]*\s[^`]*`)/;

/** Comments are blanked and indented fences moved left, so line numbers stay and code is still seen as code. */
function visible(body: string): string {
  return body
    .replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ''))
    .replace(/^[ \t]+(?=```|~~~)/gm, '');
}

function firstLineWarning(lines: string[]): string | null {
  const first = lines.map(l => l.trim()).find(l => l !== '' && !CLOSING.test(l));
  if (first === undefined) return null;
  if (/^#{1,6}\s/.test(first)) return `the first line is a heading; start with the answer: "${quote(first)}"`;
  const bare = first.replace(/^(?:[-*+]\s+|[*_"']+)+/, '').replace(/[*_"']+$/, '');
  return PLACEHOLDER.test(bare) && !HTML_TAG.test(bare) ? `the first line is a placeholder; start with the answer: "${quote(first)}"` : null;
}

/** What is worth rewriting in a ticket or pull request body: the first line, then each sentence over its limit. */
export function writingWarnings(body: string): string[] {
  const text = visible(body);
  const lines = text.split('\n');
  const first = firstLineWarning(lines);
  const out = first === null ? [] : [first];
  for (const b of proseBlocks(text)) {
    if (b.item && COMMAND_ITEM.test(lines[b.line - 1] ?? '')) continue;
    const limit = b.item ? SENTENCE_LIMITS.procedural : SENTENCE_LIMITS.descriptive;
    // Quoted words are someone else's, so each quotation counts as one word.
    const own = b.text.replace(/^\[[ xX]\]\s+/, '').replace(/"[^"]*"/g, 'quoted');
    for (const s of splitSentences(own)) {
      const n = wordCount(s);
      if (n > limit) out.push(`line ${b.line}: a sentence of ${n} words (limit ${limit}): "${quote(s)}"`);
    }
  }
  return out;
}
