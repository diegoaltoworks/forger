/**
 * Whether the evidence a verifier cites is real, judged against what the engine
 * itself recorded in the verifier's copy and not against the verifier's word.
 * Pure: the files and the command log are handed in as a `CopyRecord`.
 */

import {isAbsolute, join, normalize, relative} from 'path';

import {EVIDENCE_DEMOTION, type Evidence} from './verdict';

/** One command run in the verifier's copy through `run-logged`, with its exit code and output. */
export interface CommandRun {
  command: string;
  exit: number;
  output: string;
  /** The folder it ran in, relative to the root of the copy; a log written without it means the root. */
  dir?: string;
  /** Set when the output was cut to the limit; the test result lines are kept whole all the same. */
  truncated?: boolean;
  /** How long it ran; a log written without it has none. */
  seconds?: number;
}

export interface CopyRecord {
  /** The number of lines of a file in the copy, or null when it does not exist. */
  fileLines(path: string): number | null;
  /** The commands the engine saw run in the copy. */
  commands: CommandRun[];
  /** The absolute paths the root of the copy goes by: as made, with its links resolved, and as a sandbox that leaves the host names it. */
  roots?: string[];
}

export const SCREENSHOTS_DIR = 'docs/screenshots/';

const TEST_LINE = /^\s*(?:\((pass|fail)\)|(ok|not ok)\b(?:\s+\d+\s+-)?)\s+(.+?)(?:\s+\[[\d.]+m?s\])?\s*$/;
const TAP_SKIPPED = /\s#\s*(?:skip|todo)\b/i;
const VITEST_LINE = /^\s*([\u2713\u00d7\u2717\u2193])\s+(.+?)(?:\s+\d+(?:\.\d+)?m?s)?\s*$/;
const VITEST_FILE_COUNT = /\(\d+ tests?\b[^)]*\)$/;
const PLAYWRIGHT_LINE = /^\s*([\u2713\u2718-])\s+\d+\s+(?:\[[^\]]*\]\s+)?\u203a\s+(.+?)(?:\s+\(\d+(?:\.\d+)?m?s\))?\s*$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape character is what an ANSI sequence starts with
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * The one test a line reports, or null when it reports none. Reads bun's
 * `(pass) name`, TAP's `ok N - name`, vitest's one line per test and Playwright's
 * `list` line, colour codes removed. A skipped test and a vitest file line are
 * no result.
 */
export function readResultLine(raw: string): {name: string; passed: boolean} | null {
  const line = raw.replace(ANSI, '');
  const pw = PLAYWRIGHT_LINE.exec(line);
  if (pw) {
    const [, mark = '', title = ''] = pw;
    if (mark === '-') return null;
    const [first = '', ...rest] = title.split(' \u203a ').map(p => p.trim());
    const parts = [first.replace(/:\d+(?::\d+)?$/, ''), ...rest];
    return {name: parts.join(' > '), passed: mark === '\u2713'};
  }
  const tap = TEST_LINE.exec(line);
  if (tap) {
    const [, status, ok, name = ''] = tap;
    if (TAP_SKIPPED.test(name)) return null;
    return {name, passed: status === 'pass' || ok === 'ok'};
  }
  const vt = VITEST_LINE.exec(line);
  if (vt) {
    const [, mark, name = ''] = vt;
    if (mark !== '\u2193' && !VITEST_FILE_COUNT.test(name)) return {name, passed: mark === '\u2713'};
  }
  return null;
}

/** Each test the recorded runs reported, with whether it passed. */
export function testResults(commands: CommandRun[]): {name: string; passed: boolean}[] {
  const out: {name: string; passed: boolean}[] = [];
  for (const c of commands) {
    for (const line of c.output.split(/\r?\n/)) {
      const r = readResultLine(line);
      if (r) out.push(r);
    }
  }
  return out;
}

const squash = (s: string) => s.trim().replace(/\s+/g, ' ');

const segments = (s: string) => s.split(' > ').map(squash).filter(Boolean);

/**
 * Whether a reported test name is the one a reference cites: the reference as
 * written, or its ` > ` parts in order with the last part the test's own name.
 * Test tools join the describe names and the test name with ` > `, and a
 * verifier may leave out an enclosing describe.
 */
export function testNameMatches(reported: string, ref: string): boolean {
  if (reported.includes(ref)) return true;
  const want = segments(ref);
  const have = segments(reported);
  if (want.length === 0 || have.length === 0 || want.at(-1) !== have.at(-1)) return false;
  let i = 0;
  for (const part of have.slice(0, -1)) if (i < want.length - 1 && part === want[i]) i++;
  return i === want.length - 1;
}

/** Splits a shell command line into words, honouring quotes and backslashes; operators stay words of their own when spaced. */
export function shellWords(line: string): string[] {
  const words: string[] = [];
  let cur: string | null = null;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i);
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
    } else if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === '\\' && i + 1 < line.length && '"\\$`'.includes(line.charAt(i + 1))) cur += line.charAt(++i);
      else cur += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      cur = cur ?? '';
    } else if (ch === '\\' && i + 1 < line.length) {
      cur = (cur ?? '') + line.charAt(++i);
    } else if (/\s/.test(ch)) {
      if (cur !== null) words.push(cur);
      cur = null;
    } else {
      cur = (cur ?? '') + ch;
    }
  }
  if (cur !== null) words.push(cur);
  return words;
}

const folderOf = (p: string): string => normalize(p || '.').replace(/(?<=.)\/+$/, '');

const leavesCopy = (folder: string): boolean => isAbsolute(folder) || folder === '..' || folder.startsWith('../');

/** An absolute folder inside the copy, relative to its root; any other folder as it is. */
function fromRoot(folder: string, roots: string[]): string {
  if (!isAbsolute(folder)) return folder;
  const inside = roots.map(r => relative(r, folder) || '.').find(rel => !leavesCopy(rel));
  return inside ?? folder;
}

/**
 * A command and the folder it ran in, in one form: a `sh -c` or `bash -c`
 * wrapper removed, a leading `cd <folder> &&` counted into the folder, a folder
 * named by its absolute path in the copy made relative to it, and the rest split
 * into shell words so the style of quoting does not matter.
 */
export function normalizeCommand(command: string, dir = '.', roots: string[] = []): {dir: string; words: string[]} {
  let words = shellWords(command);
  let folder = folderOf(dir);
  for (let guard = 0; guard < 8; guard++) {
    const [head, second = '', third = ''] = words;
    if ((head === 'sh' || head === 'bash') && second === '-c' && words.length === 3) {
      words = shellWords(third);
    } else if (head === 'cd' && words.length > 3 && third === '&&') {
      folder = folderOf(isAbsolute(second) ? second : join(folder, second));
      words = words.slice(3);
    } else break;
  }
  return {dir: fromRoot(folder, roots), words};
}

/** Whether a cited command is a logged one: the same folder, inside the copy, and the same words. */
function sameCommand(cited: string, run: CommandRun, roots: string[] = [], citedDir = '.'): boolean {
  const a = normalizeCommand(cited, citedDir, roots);
  const b = normalizeCommand(run.command, run.dir ?? '.', roots);
  return !leavesCopy(a.dir) && a.dir === b.dir && a.words.length > 0 && a.words.length === b.words.length && a.words.every((w, i) => w === b.words[i]);
}

function insideCopy(path: string, roots: string[] = []): string | null {
  const rel = fromRoot(normalize(path), roots);
  return isAbsolute(rel) || rel.startsWith('..') ? null : rel;
}

/** Whether one piece of evidence checks out in the recorded copy. */
export function evidenceHolds(record: CopyRecord, e: Evidence): boolean {
  const ref = (e.ref ?? '').trim();
  if (ref === '') return false;
  switch (e.kind) {
    case 'file': {
      const m = /^(.*?)(?::(\d+))?$/.exec(ref);
      const path = insideCopy(m?.[1] ?? ref, record.roots);
      const lines = path === null ? null : record.fileLines(path);
      if (lines === null) return false;
      if (!m?.[2]) return true;
      const line = parseInt(m[2], 10);
      return line >= 1 && line <= lines;
    }
    case 'screenshot': {
      const path = insideCopy(ref, record.roots);
      return path !== null && path.startsWith(SCREENSHOTS_DIR) && record.fileLines(path) !== null;
    }
    case 'test': {
      const hits = testResults(record.commands).filter(t => testNameMatches(t.name, ref));
      return hits.length > 0 && hits.every(t => t.passed);
    }
    case 'command':
      return record.commands.some(c => c.exit === 0 && sameCommand(ref, c, record.roots));
    // Only the engine's own spec check is evidence of kind check; a verifier cannot claim it.
    default:
      return false;
  }
}

/** The citations of an entry that do not check out, as "kind ref". */
export function failedCitations(evidence: Evidence[], holds: (e: Evidence) => boolean): string[] {
  return evidence.filter(e => !holds(e)).map(e => `${e.kind} ${(e.ref ?? '').trim()}`.trim());
}

const CUT_NOTE = ' (a command output in the log was cut to its limit; run the cited test file by itself)';

/** Whether a logged run is one a citation points at: the cited command, or a run that reported the cited test. */
function citationMatches(e: Evidence, run: CommandRun, roots: string[]): boolean {
  const ref = (e.ref ?? '').trim();
  if (e.kind === 'command') return sameCommand(ref, run, roots);
  return e.kind === 'test' && testResults([run]).some(t => testNameMatches(t.name, ref));
}

/**
 * Entries demoted over a test citation say so when a run they cite was cut, since
 * the result may be what was dropped. An entry that cites no command, for a test
 * no run reported, names no run: any cut one may be where the test ran.
 */
export function noteCutOutput<E extends {demoted?: string; evidence?: Evidence[]}>(entries: E[], commands: CommandRun[], roots: string[] = []): E[] {
  return entries.map(e => {
    const evidence = e.evidence ?? [];
    if (!e.demoted?.startsWith(EVIDENCE_DEMOTION) || !evidence.some(x => x.kind === 'test')) return e;
    const cited = commands.filter(c => evidence.some(x => citationMatches(x, c, roots)));
    const own = cited.length > 0 || evidence.some(x => x.kind === 'command') ? cited : commands;
    return own.some(c => c.truncated) ? {...e, demoted: e.demoted + CUT_NOTE} : e;
  });
}
