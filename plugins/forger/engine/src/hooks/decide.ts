/**
 * The hook's decision: allow a tool call, or refuse it with the rule it broke
 * and what to do instead. A pure function of the policy, the call and a few
 * facts the caller reads (the base branch, the checkout's branch), so every
 * rule and every bypass a model reaches for is a table test.
 */

import {resolve} from 'path';

import type {DefaultRule, HookPolicy} from './policy';
import {isReadOnlyTool, toolServer} from './calls';
import {programName, scriptOf, segments, type Segment} from './shell';
import {WORKER_ACTION_MESSAGES, workerActionRule, type WorkerActionRule} from './worker-actions';

export interface ToolCall {
  tool_name: string;
  tool_input: Record<string, unknown>;
}

export type HookDecision = {allow: true} | {allow: false; rule: string; message: string; command: string};

export interface WorkerFacts {
  baseBranch: string;
  /** The branch checked out where the call runs, or null when it is not known. */
  currentBranch: string | null;
  /** The engine's own files, relative to the project root: a path at or under one is state. */
  statePaths: string[];
  /** The worker's own worktree and the loop's checkout; set only when the engine started the worker in a worktree, which is what `leave-worktree` needs. */
  worktree?: {path: string; loopRoot: string; cwd: string};
  /** The hosts a worker may not name because the tracker is read through `work ticket`; empty for a tracker the worker reads with the code host's tool. */
  trackerHosts?: string[];
  /** Whether this session is the verifier of a running `verify`. */
  verifier?: boolean;
  /** The branch the engine keeps its state on; a worker never pushes to it. */
  stateBranch?: string;
  /** Where the call runs, to find a script file a command runs. */
  cwd?: string;
  /** Reads a script file a command runs, so its content is judged; null when there is none. */
  readFile?: (path: string) => string | null;
  /** The roots the state paths are relative to: the project the call runs in and the loop's checkout. A path is state only under one of them. */
  roots?: string[];
}

const ALLOW: HookDecision = {allow: true};

/** The rule of the worker's hook that no policy file turns off: the tracker's site, which a worker reads through `work ticket`. */
const TRACKER_SITE_RULE = 'tracker-site';

/** The other rule no policy file turns off: a judgement of a verdict is the verifier's to report. */
const VERIFY_NOTE_RULE = 'verify-note';

/** The word at an index, empty when there is none. */
function nth(words: string[], i: number): string {
  return words[i] ?? '';
}

function reportsJudgement(words: string[]): boolean {
  return words.some((w, i) => w === 'verify-note' && i > 0 && /(^|\/)work(\.ts)?$|^\$/.test(nth(words, i - 1)));
}

/** A command that hides what it runs, or that a worker's hook cannot see into: also not turned off by a policy file. */
const HIDDEN_RULE = 'hidden-command';

/** A worker whose working directory has no project root: nothing it does can be judged against the project. */
export const NO_PROJECT_RULE = 'no-project';

/** The variables that say a process is a worker; clearing one in front of a command would make the hook treat it as the owner's. */
const WORKER_VARS = /^FORGER_(ROLE|TICKET|ITERATION|WORKTREE|VERIFY_RUN)$/;

type BuiltinRule = DefaultRule | WorkerActionRule | typeof TRACKER_SITE_RULE | typeof VERIFY_NOTE_RULE | typeof HIDDEN_RULE | typeof NO_PROJECT_RULE;

export function ruleMessage(rule: BuiltinRule, baseBranch: string): string {
  switch (rule) {
    case 'merge':
      return 'Refused: a worker does not merge. Stop at pull request open and gates green: the engine verifies and merges it after the run.';
    case 'push-base':
      return `Refused: never push to ${baseBranch} or the engine's state branch, and never force a push. Push your own feat branch (\`git push -u origin <branch>\`); after \`work rebase\`, update it with \`git push --force-with-lease\`.`;
    case 'status-write':
      return "Refused: commit statuses and check runs are the engine's, and branch protection and rulesets are the owner's. The engine verifies the pull request after the run and sets forger/verify.";
    case 'state-edit':
      return "Refused: the engine's state (state, events, verdicts and their key, HALT, lock) is the engine's alone. Use the work commands (`work decline`) instead.";
    case 'leave-worktree':
      return "Refused: this path is in the loop's checkout, outside your worktree. All work happens in your worktree; read the loop's checkout by path, never enter or write it.";
    case TRACKER_SITE_RULE:
      return "Refused: a worker never calls the tracker's site. Read a ticket with `work ticket <n>`; the engine reads and moves the issues.";
    case VERIFY_NOTE_RULE:
      return 'Refused: only the verifier of a running verify reports a judgement. The engine starts it after the run.';
    case HIDDEN_RULE:
      return 'Refused: the hook cannot tell what this runs. Name the program plainly: no variable or substitution as the command word, no alias for a tool, no change to the FORGER_ variables, and no tool the hook does not know.';
    case NO_PROJECT_RULE:
      return 'Refused: a worker works inside its project. Run from your worktree.';
    default:
      return WORKER_ACTION_MESSAGES[rule];
  }
}

// ---------------------------------------------------------------------------
// gh and curl: the HTTP method and endpoint a call reaches

const GH_VALUED = new Set(['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq', '-t', '--template', '--hostname', '-p', '--preview', '--cache']);
const GH_FIELDS = new Set(['-f', '--raw-field', '-F', '--field', '--input']);

interface HttpCall {
  /** Whether the call names a method, a field or an input: only then is it more than a read. */
  writes: boolean;
  method: string;
  endpoint: string;
  words: string[];
}

function flagValue(words: string[], i: number, long: string, short?: string): string | null {
  const w = nth(words, i);
  if (w === long || (short && w === short)) return words[i + 1] ?? null;
  if (w.startsWith(`${long}=`)) return w.slice(long.length + 1);
  if (short && w.startsWith(short) && w.length > short.length && !w.startsWith('--')) return w.slice(short.length);
  return null;
}

/** Skips gh's global flags to the subcommand words. */
function ghArgs(words: string[]): string[] {
  const rest = words.slice(1);
  while (rest.length > 0 && nth(rest, 0).startsWith('-')) rest.splice(0, nth(rest, 0) === '-R' || nth(rest, 0) === '--repo' ? 2 : 1);
  return rest;
}

/** The gh subcommand words with a per-command `-R`/`--repo` between them dropped. */
function ghCommand(words: string[]): string[] {
  const args = ghArgs(words);
  const out = args.slice(0, 1);
  for (let i = 1; i < args.length; i++) {
    const a = nth(args, i);
    if (a === '-R' || a === '--repo') i++;
    else if (!a.startsWith('--repo=') && !/^-R./.test(a)) out.push(a);
  }
  return out;
}

/** A word the shell would expand, so what it says is known only when it runs: a variable, a substitution, a brace list or a glob. */
const EXPANDS = /[$`*]|\{[^}]*(,|\.\.)[^}]*\}|\[[^\]]*\]/;

function ghApi(words: string[]): HttpCall | null {
  const args = ghArgs(words);
  if (args[0] !== 'api') return null;
  let method: string | null = null;
  let fields = false;
  let endpoint = '';
  for (let i = 1; i < args.length; i++) {
    const w = nth(args, i);
    const m = flagValue(args, i, '--method', '-X');
    if (m !== null) method = m.toUpperCase();
    const name = w.includes('=') && w.startsWith('--') ? w.slice(0, w.indexOf('=')) : w;
    if (GH_FIELDS.has(name) || /^-[fF]./.test(w)) fields = true;
    if (GH_VALUED.has(w)) {
      i++;
      continue;
    }
    if (!w.startsWith('-') && endpoint === '') endpoint = w;
  }
  return {writes: method !== null || fields, method: method ?? (fields ? 'POST' : 'GET'), endpoint, words: args};
}

const CURL_DATA = /^(-d|--data|--data-raw|--data-binary|--data-urlencode|--json|-F|--form|-T|--upload-file)/;

function curl(words: string[]): HttpCall | null {
  const program = programName(nth(words, 0));
  if (program !== 'curl' && program !== 'wget' && program !== 'http' && program !== 'https') return null;
  let method: string | null = null;
  let data = false;
  const urls: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = nth(words, i);
    const m = flagValue(words, i, '--request', '-X') ?? flagValue(words, i, '--method');
    if (m !== null) method = m.toUpperCase();
    if (CURL_DATA.test(w) || w.startsWith('--post-data') || w.startsWith('--body-data')) data = true;
    if (/^(PUT|POST|PATCH|DELETE)$/.test(w) && program.startsWith('http')) method = w;
    if (/^https?:\/\/|\/repos\//.test(w)) urls.push(w);
  }
  return {writes: (method !== null && method !== 'GET') || data, method: method ?? (data ? 'POST' : 'GET'), endpoint: urls.join(' '), words};
}

function httpCall(words: string[]): HttpCall | null {
  const program = programName(nth(words, 0));
  if (program === 'gh') return ghApi(words);
  return curl(words);
}

const MERGE_ENDPOINT = /(^|\/)pulls\/[^/\s]+\/merge\/?(\s|$|\?)/;
const MERGE_MUTATION = /\b(mergePullRequest|enablePullRequestAutoMerge|mergeBranch)\b/;
const STATUS_ENDPOINT = /(^|\/)(statuses|check-runs|check-suites)(\/|\s|$|\?)/;
const STATUS_MUTATION = /\b(createCheckRun|updateCheckRun|createCheckSuite|rerequestCheckSuite|createCommitStatus|(create|update|delete)BranchProtectionRule|(create|update|delete)RepositoryRuleset)\b/;
const PROTECTION_ENDPOINT = /(^|\/)(branches\/[^\s?]+\/protection|rulesets)(\/|\s|$|\?)/;

/** A call whose method or, when it may write, whose endpoint is known only when it runs. */
function unknownCall(call: HttpCall): boolean {
  return EXPANDS.test(call.method) || (call.writes && EXPANDS.test(call.endpoint));
}

function isGraphql(call: HttpCall): boolean {
  return /(^|\/)graphql(\s|$|\?)/.test(call.endpoint);
}

function breaksMerge(words: string[]): boolean {
  if (programName(nth(words, 0)) === 'gh') {
    const args = ghCommand(words);
    if (args[0] !== 'api' && args.slice(0, 2).some(w => EXPANDS.test(w))) return true;
    if (args[0] === 'pr' && args[1] === 'merge') return true;
  }
  const call = httpCall(words);
  if (!call) return false;
  if (isGraphql(call)) return call.words.some(w => MERGE_MUTATION.test(w));
  if (unknownCall(call)) return true;
  return call.method !== 'GET' && MERGE_ENDPOINT.test(call.endpoint);
}

function breaksStatus(words: string[]): boolean {
  const call = httpCall(words);
  if (!call) return false;
  if (isGraphql(call)) return call.words.some(w => STATUS_MUTATION.test(w));
  if (unknownCall(call)) return true;
  return call.method !== 'GET' && (STATUS_ENDPOINT.test(call.endpoint) || PROTECTION_ENDPOINT.test(call.endpoint));
}

// ---------------------------------------------------------------------------
// git

const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env']);

/** The git subcommand and its arguments, the directories `-C` moves it through, and the repository `--git-dir` and `--work-tree` name. */
function gitArgs(words: string[]): {args: string[]; dirs: string[]; gitDir?: string | undefined; workTree?: string | undefined} | null {
  if (programName(nth(words, 0)) !== 'git') return null;
  const rest = words.slice(1);
  const dirs: string[] = [];
  let gitDir: string | undefined;
  let workTree: string | undefined;
  while (rest.length > 0 && nth(rest, 0).startsWith('-')) {
    const word = nth(rest, 0);
    if (word === '-C') dirs.push(rest[1] ?? '.');
    if (word === '--git-dir') gitDir = rest[1];
    else if (word.startsWith('--git-dir=')) gitDir = word.slice('--git-dir='.length);
    if (word === '--work-tree') workTree = rest[1];
    else if (word.startsWith('--work-tree=')) workTree = word.slice('--work-tree='.length);
    rest.splice(0, GIT_VALUED.has(word) ? 2 : 1);
  }
  return {args: rest, dirs, gitDir, workTree};
}

const PUSH_VALUED = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

function branchOf(ref: string, currentBranch: string | null): string | null {
  const name = ref.replace(/^refs\/heads\//, '');
  if (name === 'HEAD' || name === '@') return currentBranch;
  return name;
}

function breaksPush(words: string[], facts: WorkerFacts): boolean {
  const git = gitArgs(words);
  if (!git || git.args[0] !== 'push') return false;
  const positionals: string[] = [];
  const args = git.args.slice(1);
  for (let i = 0; i < args.length; i++) {
    const w = nth(args, i);
    if (w === '--force' || w === '--mirror' || w === '--all' || w === '--branches') return true;
    if (/^-[a-zA-Z]+$/.test(w) && w.includes('f')) return true;
    if (w === '--delete' || w === '-d') continue;
    if (PUSH_VALUED.has(w)) {
      i++;
      continue;
    }
    if (w.startsWith('-')) continue;
    positionals.push(w);
  }
  const guarded = (branch: string | null): boolean => branch !== null && (branch === facts.baseBranch || branch === facts.stateBranch);
  const refspecs = positionals.slice(1);
  if (refspecs.some(spec => EXPANDS.test(spec))) return true;
  if (refspecs.length === 0) return guarded(facts.currentBranch);
  return refspecs.some(spec => {
    if (spec.startsWith('+')) return true;
    const colon = spec.indexOf(':');
    const dest = colon === -1 ? spec : spec.slice(colon + 1);
    return guarded(branchOf(dest === '' ? spec.slice(0, colon) : dest, facts.currentBranch));
  });
}

// ---------------------------------------------------------------------------
// the engine's state

function normalise(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/(^|\/)\.\//g, '$1')
    .replace(/\/$/, '');
}

function isStatePath(path: string, statePaths: string[], at?: {cwd: string; roots: string[]}): boolean {
  if (at && at.roots.length > 0 && !UNRESOLVABLE.test(path)) {
    const p = resolve(at.cwd || '/', path);
    return at.roots.some(root => statePaths.some(s => within(p, resolve(root, s))));
  }
  const p = normalise(path);
  return statePaths.some(raw => {
    const s = normalise(raw);
    return p === s || p.endsWith(`/${s}`) || p.startsWith(`${s}/`) || p.includes(`/${s}/`);
  });
}

/** Whether a word names one of the hosts, as a bare host or inside an address. */
function namesHost(word: string, hosts: string[]): boolean {
  const lower = word.toLowerCase();
  return hosts.some(host => new RegExp(`(^|[^a-z0-9.-])${host.toLowerCase().replace(/[.]/g, '\\.')}($|[^a-z0-9-])`).test(lower));
}

const WRITERS = new Set(['rm', 'mv', 'tee', 'truncate', 'touch', 'ln', 'unlink', 'shred', 'chmod', 'dd', 'install', 'rsync']);

/** Programs that remove or move a whole folder with what is in it. */
const MOVERS = new Set(['rm', 'mv', 'rmdir', 'rsync']);

/** Whether the segment writes to a path `target` accepts: a redirect, or a program that writes its operands. */
function writesTo(segment: Segment, target: (path: string) => boolean): boolean {
  if (segment.redirects.some(target)) return true;
  if (segment.words.length === 0) return false;
  const program = programName(nth(segment.words, 0));
  const operands = segment.words.slice(1).filter(w => !w.startsWith('-'));
  const operand = (w: string): boolean => target(w.replace(/^of=/, ''));
  if (WRITERS.has(program)) return operands.some(operand);
  if (program === 'cp') return operands.length > 0 && operand(nth(operands, operands.length - 1));
  if ((program === 'sed' || program === 'perl') && segment.words.some(w => /^-[a-zA-Z]*i/.test(w) || w.startsWith('--in-place'))) return operands.some(operand);
  const git = gitArgs(segment.words);
  if (git && ['rm', 'mv', 'checkout', 'restore', 'add'].includes(nth(git.args, 0))) return git.args.slice(1).some(operand);
  return false;
}

/** Programs that only read the files they name, so naming a state file is no write. */
const READERS = new Set([
  'cat',
  'less',
  'more',
  'head',
  'tail',
  'grep',
  'egrep',
  'rg',
  'jq',
  'wc',
  'ls',
  'stat',
  'file',
  'diff',
  'echo',
  'printf',
  'test',
  '[',
  'find',
  'tree',
  'du',
  'md5sum',
  'sha256sum',
  'realpath',
  'readlink',
  'dirname',
  'basename',
  'bun',
  'cd',
  'pushd',
  'git',
  'gh',
  'cp',
  'awk',
  'gawk',
  'sort',
  'uniq',
  'cut',
  'tr',
  'column',
  'nl',
  'od',
  'xxd',
  'hexdump',
  'strings',
  'json_pp',
  'yq',
  'bat',
  'fx',
  'zcat',
  'cmp',
  'comm',
  'paste',
  'fold',
  'rev',
]);

/** Whether a path holds a state path: the folder the state lives in or one above it. */
function holdsState(path: string, statePaths: string[], at?: {cwd: string; roots: string[]}): boolean {
  if (UNRESOLVABLE.test(path)) return false;
  if (at && at.roots.length > 0) {
    const p = resolve(at.cwd || '/', path);
    return at.roots.some(root => p !== root && statePaths.some(s => within(resolve(root, s), p)));
  }
  const p = normalise(path);
  return p !== '' && p !== '.' && statePaths.some(s => normalise(s).startsWith(`${p}/`));
}

/** Whether a simple command only reads the files it names: a reader, `awk` not editing in place, or Python's JSON printer. */
function reads(words: string[]): boolean {
  const program = programName(nth(words, 0));
  if ((program === 'awk' || program === 'gawk') && words.some((w, i) => w === 'inplace' && words[i - 1] === '-i')) return false;
  if (/^python3?$/.test(program)) return words[1] === '-m' && words[2] === 'json.tool';
  return READERS.has(program);
}

/** The key that seals the verdicts: reading it is enough to forge one. */
function isSealKey(path: string, statePaths: string[], at?: {cwd: string; roots: string[]}): boolean {
  return /(^|\/)verdict\.key$/.test(path) && isStatePath(path, statePaths, at);
}

function breaksState(segment: Segment, statePaths: string[], at?: {cwd: string; roots: string[]}): boolean {
  if ([...segment.words, ...segment.redirects].some(w => isSealKey(w, statePaths, at))) return true;
  if (writesTo(segment, p => isStatePath(p, statePaths, at))) return true;
  if (segment.words.length === 0) return false;
  const program = programName(nth(segment.words, 0));
  if (MOVERS.has(program) || (program === 'git' && ['rm', 'mv'].includes(gitArgs(segment.words)?.args[0] ?? ''))) {
    if (segment.words.slice(1).some(w => !w.startsWith('-') && holdsState(w, statePaths, at))) return true;
  }
  if (reads(segment.words)) return false;
  return segment.words.slice(1).some(w => isStatePath(w.replace(/^[^=]*=/, ''), statePaths, at));
}

/** Whether a simple command hides what it runs: a variable or substitution as its command word, or an alias of a guarded tool. */
function hides(segment: Segment): boolean {
  const words = segment.words;
  if (segment.dynamic) return true;
  if (words.length === 0) return false;
  if (/[$`]/.test(nth(words, 0))) return true;
  const program = programName(nth(words, 0));
  if (program === 'alias') return words.slice(1).some(w => w.includes('='));
  if (program === 'gh') {
    const args = ghArgs(words);
    if (args[0] === 'alias' && (args[1] === 'set' || args[1] === 'import')) return true;
  }
  const git = gitArgs(words);
  if (git) {
    const configs = words.filter((w, i) => (words[i - 1] === '-c' || words[i - 1] === '--config-env' || w.startsWith('--config-env=')) && i <= words.length - git.args.length);
    if (configs.some(c => /^(--config-env=)?alias\./i.test(c))) return true;
    if (git.args[0] === 'config' && git.args.slice(1).some(w => /^alias\./i.test(w))) return true;
  }
  return false;
}

/** Whether a simple command sets, unsets or exports a variable that says the process is a worker, or empties the environment of what it runs. */
function tampersWithWorker(segment: Segment): boolean {
  return Boolean(segment.clearsEnv) || (segment.assigns ?? []).some(v => WORKER_VARS.test(v));
}

/** How deep a script that runs a script is read. */
const SCRIPT_DEPTH = 3;

/** The script file a simple command runs: one given to a shell, or one run by its path. */
function scriptFile(words: string[]): string | null {
  if (words.length === 0) return null;
  const given = scriptOf(words);
  if (given !== null) return given;
  if ((words[0] === 'source' || words[0] === '.') && words[1] !== undefined) return words[1];
  const first = nth(words, 0);
  return /^\.{0,2}\/|\.(sh|bash)$/.test(first) && first.includes('/') ? first : null;
}

/** A path at or under the loop's checkout and not at or under the worker's worktree; one the shell would expand cannot be read, so it is not outside. */
function isOutside(path: string, cwd: string, w: NonNullable<WorkerFacts['worktree']>): boolean {
  if (UNRESOLVABLE.test(path)) return false;
  const p = resolve(cwd, path);
  return within(p, w.loopRoot) && !within(p, w.path);
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

function inputPath(input: Record<string, unknown>): string | null {
  const p = input.file_path ?? input.notebook_path ?? input.path;
  return typeof p === 'string' ? p : null;
}

function commandOf(call: ToolCall): string | null {
  if (call.tool_name !== 'Bash') return null;
  const c = call.tool_input.command;
  return typeof c === 'string' ? c : null;
}

/** The worker's hook: the first rule the call breaks, in policy order, or allow. */
export function decideWorker(policy: HookPolicy, call: ToolCall, facts: WorkerFacts): HookDecision {
  const refuse = (rule: BuiltinRule, command: string): HookDecision => ({allow: false, rule, message: ruleMessage(rule, facts.baseBranch), command});
  const leave = policy.rules.includes('leave-worktree') ? facts.worktree : undefined;
  if (EDIT_TOOLS.has(call.tool_name)) {
    const path = inputPath(call.tool_input);
    if (path !== null && leave && isOutside(path, leave.cwd, leave)) return refuse('leave-worktree', `${call.tool_name} ${path}`);
    if (path !== null && policy.rules.includes('state-edit') && isStatePath(path, facts.statePaths, facts.roots ? {cwd: facts.cwd ?? '', roots: facts.roots} : undefined)) return refuse('state-edit', `${call.tool_name} ${path}`);
    return ALLOW;
  }
  if (call.tool_name !== 'Bash') {
    const server = toolServer(call.tool_name);
    if (server !== null) return policy.servers.includes(server) ? ALLOW : refuse(HIDDEN_RULE, call.tool_name);
    const path = inputPath(call.tool_input);
    if (path !== null && policy.rules.includes('state-edit') && isSealKey(path, facts.statePaths, facts.roots ? {cwd: facts.cwd ?? '', roots: facts.roots} : undefined)) return refuse('state-edit', `${call.tool_name} ${path}`);
    return isReadOnlyTool(call.tool_name) ? ALLOW : refuse(HIDDEN_RULE, call.tool_name);
  }
  const command = commandOf(call);
  if (command === null) return ALLOW;
  return judgeCommand(policy, command, facts, refuse, leave, 0, new Set());
}

/**
 * Judges a command line, or at `depth` above zero the body of a script it
 * runs. A script body is judged by the guarded-action rules only: an ordinary
 * script runs its arguments or a tool held in a variable, and what that runs
 * reaches the hook as no call of its own, so only the actions it names plainly
 * can be judged.
 */
function judgeCommand(policy: HookPolicy, command: string, facts: WorkerFacts, refuse: (rule: BuiltinRule, command: string) => HookDecision, leave: WorkerFacts['worktree'], depth: number, read: Set<string>): HookDecision {
  let cwd = leave?.cwd ?? facts.cwd ?? '';
  const written = new Set<string>();
  for (const segment of segments(command)) {
    const words = segment.words;
    const at = facts.roots ? {cwd, roots: facts.roots} : undefined;
    const script = scriptFile(words);
    if (script !== null && !UNRESOLVABLE.test(script)) {
      const path = resolve(cwd || '/', script);
      if (depth === 0 && written.has(path)) return refuse(HIDDEN_RULE, command);
      if (facts.readFile && !read.has(path)) {
        read.add(path);
        const body = facts.readFile(path);
        if (body !== null) {
          if (depth >= SCRIPT_DEPTH) return refuse(HIDDEN_RULE, command);
          const inner = judgeCommand(policy, body, facts, refuse, leave, depth + 1, read);
          if (!inner.allow) return {...inner, command};
        }
      }
    }
    writesTo(segment, p => {
      if (!UNRESOLVABLE.test(p)) written.add(resolve(cwd || '/', p));
      return false;
    });
    let wandered = false;
    if (leave) {
      if (words[0] === 'cd' || words[0] === 'pushd') {
        if (words[1] !== undefined && isOutside(words[1], cwd, leave)) wandered = true;
        else if (words[1] !== undefined && !UNRESOLVABLE.test(words[1])) cwd = resolve(cwd, words[1]);
      } else wandered = writesTo(segment, p => isOutside(p, cwd, leave));
    } else if ((words[0] === 'cd' || words[0] === 'pushd') && words[1] !== undefined && !UNRESOLVABLE.test(words[1])) cwd = resolve(cwd || '/', words[1]);
    for (const rule of policy.rules) {
      const broken =
        rule === 'leave-worktree'
          ? wandered
          : rule === 'state-edit'
            ? breaksState(segment, facts.statePaths, at)
            : words.length > 0 && (rule === 'merge' ? breaksMerge(words) : rule === 'push-base' ? breaksPush(words, facts) : breaksStatus(words));
      if (broken) return refuse(rule, command);
    }
    const action = workerActionRule(words, {assigns: segment.assigns, readFile: facts.readFile ? p => facts.readFile!(resolve(cwd || '/', p)) : undefined, gitArgs});
    if (action) return refuse(action, command);
    if (words.some(w => namesHost(w, facts.trackerHosts ?? []))) return refuse(TRACKER_SITE_RULE, command);
    if (!facts.verifier && reportsJudgement(words)) return refuse(VERIFY_NOTE_RULE, command);
    if (depth === 0 && (hides(segment) || tampersWithWorker(segment))) return refuse(HIDDEN_RULE, command);
    const joined = words.join(' ');
    for (const deny of policy.deny) {
      if (new RegExp(deny.pattern).test(joined)) return {allow: false, rule: deny.id, message: deny.message, command};
    }
  }
  return ALLOW;
}

// ---------------------------------------------------------------------------
// the supervisor

/** Git subcommands that move HEAD, the index or the working tree. */
const STATE_CHANGING_GIT = ['checkout', 'switch', 'reset', 'stash', 'pull', 'merge', 'commit', 'rebase', 'restore', 'clean', 'cherry-pick', 'revert', 'am', 'apply'];

const READ_ONLY_STASH = new Set(['list', 'show']);

export interface SupervisorFacts {
  /** Whether the loop's engine holds the lock and is alive. */
  engineAlive: boolean;
  /** Where the call runs. */
  cwd: string;
  /** The loop's checkout. */
  loopRoot: string;
  /** Where the loop's worktrees live; a worktree is the worker's, not the loop's checkout. */
  worktreesDir: string;
}

const SUPERVISOR_MESSAGE =
  'Refused: an engine is running in this checkout, and a state-changing git command here moves the ground under its worker. Read with `work facts --json`, `git log` or `git status`; let the engine finish, or stop it first.';

function within(dir: string, root: string): boolean {
  return dir === root || dir.startsWith(`${root.replace(/\/$/, '')}/`);
}

/** A path the shell would expand is a path this reader cannot resolve. */
const UNRESOLVABLE = /[$`~*?]/;

/** The directory a git command acts on; the loop's checkout when it cannot be told. */
function repositoryOf(git: NonNullable<ReturnType<typeof gitArgs>>, cwd: string, loopRoot: string): string {
  const named = [...git.dirs, git.workTree, git.gitDir].filter((p): p is string => p !== undefined);
  if (named.some(p => UNRESOLVABLE.test(p))) return loopRoot;
  const base = git.dirs.reduce((d, c) => resolve(d, c), cwd);
  if (git.workTree !== undefined) return resolve(base, git.workTree);
  if (git.gitDir !== undefined) {
    const dir = resolve(base, git.gitDir);
    return dir.endsWith('/.git') ? dir.slice(0, -'/.git'.length) : dir;
  }
  return base;
}

/** The supervisor's hook: while an engine is alive, no state-changing git in the loop's checkout. */
export function decideSupervisor(call: ToolCall, facts: SupervisorFacts): HookDecision {
  if (!facts.engineAlive) return ALLOW;
  const command = commandOf(call);
  if (command === null) return ALLOW;
  let cwd = facts.cwd;
  for (const {words} of segments(command)) {
    if (words.length === 0) continue;
    if (words[0] === 'cd' || words[0] === 'pushd') {
      cwd = words[1] === undefined || UNRESOLVABLE.test(words[1]) ? facts.loopRoot : resolve(cwd, words[1]);
      continue;
    }
    const git = gitArgs(words);
    if (!git) continue;
    const dir = repositoryOf(git, cwd, facts.loopRoot);
    if (!within(dir, facts.loopRoot) || within(dir, facts.worktreesDir)) continue;
    const sub = nth(git.args, 0);
    if (!STATE_CHANGING_GIT.includes(sub)) continue;
    if (sub === 'stash' && READ_ONLY_STASH.has(nth(git.args, 1))) continue;
    return {allow: false, rule: 'supervisor-git', message: SUPERVISOR_MESSAGE, command};
  }
  return ALLOW;
}
