/**
 * A guard's declared reach: `Reach: <search>` lines under Guards, each a search
 * that prints the files the new guard would fail on. A ticket that does not
 * name them all is larger than it reads.
 *
 * The command comes from an issue body and runs on the host unattended, so it
 * is parsed into arguments against an allow list and quoted again one by one,
 * never handed to a shell as written. It must print file names only: what it
 * prints goes into a comment on the issue.
 */

import type {CapturingRunner} from '../../ports';
import {parseCriteria} from '../verdict';
import {namedIn, section} from './problems';

export function parseReaches(body: string): string[] {
  return section(body, 'guards')
    .split('\n')
    .flatMap(line => {
      const m = /^\s*(?:[-*]\s+)?Reach:\s*(.+?)\s*$/i.exec(line);
      if (!m) return [];
      const reach = m[1];
      if (reach === undefined) return [];
      return [/^`([^`]+)`/.exec(reach)?.[1] ?? reach];
    });
}

/** The words of a command as a shell would split them; null when it holds anything a shell would act on. */
function words(command: string): string[] | null {
  const out: string[] = [];
  const word = /\s*(?:((?:'[^']*'|"[^"$`\\]*"|[^\s'"\\$`|&;<>(){}*?[\]#])+)|$)/y;
  while (word.lastIndex < command.length) {
    const m = word.exec(command);
    if (!m) return null;
    if (m[1] !== undefined) out.push(m[1].replace(/'([^']*)'|"([^"]*)"/g, (_, single, double) => single ?? double));
  }
  return out;
}

interface Program {
  /** Short options that take no value. */
  flags: string;
  /** Short options that take one. */
  valued: string;
  /** Short options that make it print file names only. */
  lists: string;
  long: RegExp;
}

const LIST_LONG = /^--(?:files-with-matches|files-without-match|name-only)$/;
const COMMON_LONG = 'files-with-matches|files-without-match|extended-regexp|fixed-strings|ignore-case|word-regexp|perl-regexp|regexp=.*';

const PROGRAMS: Record<string, Program> = {
  grep: {flags: 'lLrEFGPiwxvIHnsa', valued: 'e', lists: 'lL', long: new RegExp(`^--(?:${COMMON_LONG}|recursive|include=.*|exclude=.*|exclude-dir=.*)$`)},
  'git grep': {flags: 'lLrEFGPiwxvIHna', valued: 'e', lists: 'lL', long: new RegExp(`^--(?:${COMMON_LONG}|recursive|name-only|untracked)$`)},
  rg: {flags: 'lFPiwxvUSsn', valued: 'egtT', lists: 'l', long: new RegExp(`^--(?:${COMMON_LONG}|hidden|multiline|glob=.*|type=.*|type-not=.*)$`)},
};

export type Search = {ok: true; line: string} | {ok: false; why: string};

const quote = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

export function readOnlySearch(command: string): Search {
  const no = (why: string): Search => ({ok: false, why});
  const argv = words(command);
  if (argv === null) return no('it holds a pipe, a redirect, a substitution, an unquoted glob or an open quote');
  const name = argv[0] === 'git' ? argv.slice(0, 2).join(' ') : argv[0] ?? '';
  const program = Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name] : null;
  if (!program) return no('only grep, git grep and rg are run');
  const args = argv.slice(name.split(' ').length);
  const operands: string[] = [];
  let lists = false;
  let recursive = false;
  let pattern = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === undefined) break;
    if (arg === '--') {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      if (!program.long.test(arg)) return no(`the option ${arg} is not allowed (a value is written --name=value)`);
      lists ||= LIST_LONG.test(arg);
      recursive ||= arg === '--recursive';
      pattern ||= arg.startsWith('--regexp=');
      continue;
    }
    if (arg.length < 2 || !arg.startsWith('-')) {
      operands.push(arg);
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const letter = arg[j];
      if (letter === undefined) break;
      if (program.valued.includes(letter)) {
        pattern ||= letter === 'e';
        if (j === arg.length - 1) i++;
        break;
      }
      if (!program.flags.includes(letter)) return no(`the option -${letter} is not allowed`);
      lists ||= program.lists.includes(letter);
      recursive ||= letter === 'r';
    }
  }
  if (!lists) return no('it must print file names only: add -l');
  if (!pattern && operands.length === 0) return no('it has no pattern');
  const paths = pattern ? operands : operands.slice(1);
  if (paths.some(p => /^[/~]/.test(p) || p.split('/').includes('..'))) return no('it searches outside the repository');
  if (name === 'grep' && !recursive && paths.length === 0) return no('it names no file to search');
  const [binary, ...rest] = argv;
  return {ok: true, line: [binary, ...rest.map(quote)].join(' ')};
}

const SHOWN = 20;
const NOT_INSTALLED = 127;

/** Whether a criterion names a test whose own name says it scans. */
function namesScanningTest(criterion: string): boolean {
  const names = [...criterion.matchAll(/\btests?\s+(?:named\s+|called\s+)?(?:`([^`]+)`|"([^"]+)")|(?:`([^`]+)`|"([^"]+)")\s+tests?\b/gi)];
  return names.some(m => /\b(?:scans|every)\b/i.test(m[1] ?? m[2] ?? m[3] ?? m[4] ?? ''));
}

/** Without `search` nothing is run, and only the missing reach can be told. */
export function reachFindings(body: string, search?: CapturingRunner): {problems: string[]; warnings: string[]} {
  const problems: string[] = [];
  const warnings: string[] = [];
  const reaches = parseReaches(body);
  if (reaches.length === 0 && parseCriteria(body).some(c => namesScanningTest(c.text))) {
    warnings.push('a criterion names a test that scans files and Guards declares no reach; add "Reach: <search command>" printing the files it would fail on today');
  }
  const named = namedIn(body, ['what exists', 'what to build', 'placement']);
  for (const command of reaches) {
    const checked = readOnlySearch(command);
    if (!checked.ok) {
      problems.push(`the reach \`${command}\` was not run: ${checked.why}`);
      continue;
    }
    if (!search) continue;
    const result = search(checked.line);
    if (result.exitCode === NOT_INSTALLED) {
      warnings.push(`the reach \`${command}\` could not run here: the program is not installed`);
      continue;
    }
    // 1 is a search that matched nothing, which `grep -L` also gives with names printed.
    if (result.exitCode > 1) {
      problems.push(`the reach \`${command}\` failed with exit ${result.exitCode}: ${result.stderr.trim().split('\n')[0]}`);
      continue;
    }
    const unnamed = result.stdout
      .split('\n')
      .map(file => file.trim().replace(/^(?:\.\/)+/, ''))
      .filter(file => file !== '' && !named(file));
    if (unnamed.length === 0) continue;
    const more = unnamed.length > SHOWN ? ` and ${unnamed.length - SHOWN} more` : '';
    const list = unnamed.slice(0, SHOWN).map(file => `\`${file}\``).join(', ');
    problems.push(`the reach \`${command}\` prints files the ticket does not name: ${list}${more}; name each one, or move the guard to a ticket of its own, blocked by the tickets that clear its sites`);
  }
  return {problems, warnings};
}
