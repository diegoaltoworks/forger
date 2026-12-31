/**
 * The references to moved files that sit outside the config: which Markdown is
 * rewritten, and which lines of other tracked files still name an old path. The
 * matching is pure; the shell reads and writes the files.
 */

import {existsSync, lstatSync, readFileSync, readdirSync, writeFileSync} from 'fs';
import {join, relative} from 'path';

import {FORGER_DIR, LEGACY_DIR} from '../config';
import {LOCK_PATH, parseLock, renderLock, sha256} from '../packs';
import type {CommandRunner} from '../ports';

const ROOT_DOCS = ['AGENTS.md', 'CLAUDE.md', 'README.md'];

/** A file or folder in the legacy folder; the capture is its top-level name. */
const LEGACY_PATH = String.raw`${LEGACY_DIR.replace('.', '\\.')}\/([A-Za-z0-9_.-]+)`;
/** A path of this project only: one under the home folder or another folder belongs to somewhere else. */
const PROJECT_REFERENCE = new RegExp(String.raw`(?<![\w.~}/-])((?:\.?\/)?)` + LEGACY_PATH, 'g');
/** Looser, for the report: everything but the home folder, so a person can judge the rest. */
const ANY_REFERENCE = new RegExp(String.raw`(?<!~\/|\$HOME\/|\$\{HOME\}\/|[\w-])` + LEGACY_PATH, 'g');

/** A sentence's full stop is not part of the file name. */
const named = (moved: ReadonlySet<string>, segment: string): boolean => moved.has(segment.replace(/\.+$/, ''));

/** Pure: the text with its references to moved files pointing at `.forger/`. */
export function rewriteMovedPaths(text: string, moved: ReadonlySet<string>): string {
  return text.replace(PROJECT_REFERENCE, (whole, prefix: string, top: string) => (named(moved, top) ? `${prefix}${FORGER_DIR}/${top}` : whole));
}

export interface StaleReference {
  path: string;
  line: number;
}

/** Pure: the lines of `git grep -n -z` output that name a moved file at its old path. */
export function staleReferences(grep: string, moved: ReadonlySet<string>): StaleReference[] {
  return grep.split('\n').flatMap(row => {
    const [path, line, ...text] = row.split('\0');
    const stale = [...text.join('\0').matchAll(ANY_REFERENCE)].some(m => named(moved, m[1] ?? ''));
    return path !== undefined && stale ? [{path, line: Number(line)}] : [];
  });
}

function markdownUnder(path: string): string[] {
  if (!existsSync(path)) return [];
  const stat = lstatSync(path);
  if (stat.isDirectory()) return readdirSync(path).sort().flatMap(n => markdownUnder(join(path, n)));
  return stat.isFile() && path.endsWith('.md') ? [path] : [];
}

/**
 * A pack file that still matched its lock stays matching after the rewrite, so
 * the next upgrade does not take forger's own edit for the project's.
 */
function relock(projectRoot: string, hashes: ReadonlyMap<string, {before: string; after: string}>): void {
  const path = join(projectRoot, LOCK_PATH);
  if (!existsSync(path)) return;
  const lock = parseLock(readFileSync(path, 'utf-8'));
  let changed = false;
  for (const file of lock.packs.flatMap(p => p.files)) {
    const hash = hashes.get(file.path);
    if (hash === undefined || hash.before !== file.sha256) continue;
    file.sha256 = hash.after;
    changed = true;
  }
  if (changed) writeFileSync(path, renderLock(lock));
}

/** Rewrites the moved Markdown and the root docs; returns the files it changed, relative to the root. */
export function rewriteDocs(projectRoot: string, moved: ReadonlySet<string>): string[] {
  const files = [...[...moved].sort().flatMap(n => markdownUnder(join(projectRoot, FORGER_DIR, n))), ...ROOT_DOCS.flatMap(n => markdownUnder(join(projectRoot, n)))];
  const hashes = new Map<string, {before: string; after: string}>();
  for (const file of files) {
    const before = readFileSync(file, 'utf-8');
    const after = rewriteMovedPaths(before, moved);
    if (after === before) continue;
    writeFileSync(file, after);
    hashes.set(relative(projectRoot, file), {before: sha256(before), after: sha256(after)});
  }
  relock(projectRoot, hashes);
  return [...hashes.keys()];
}

/** The lines of tracked files that still name an old path. */
export function findStale(run: CommandRunner, moved: ReadonlySet<string>): StaleReference[] {
  return staleReferences(run(`git -c core.quotePath=false grep -n -z -I -F -e ${LEGACY_DIR}/ -- .`), moved);
}
