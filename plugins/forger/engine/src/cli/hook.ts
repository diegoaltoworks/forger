import {execSync} from 'child_process';
import {closeSync, fstatSync, openSync, readFileSync, readSync} from 'fs';
import {dirname, isAbsolute, join, resolve} from 'path';

import {gitStateStore, localStateFor, redact, REDACTED_VARIABLES} from '../adapters';
import {isProjectRoot, loadConfig, workerBlockedHosts, type WorkloopConfig} from '../config';
import {decideSupervisor, decideWorker, DEFAULT_POLICY, NO_PROJECT_RULE, ruleMessage, HOOKS_POLICY_PATH, parseHookPolicy, toolCalls, type HookDecision, type HookPayload, type HookPolicy, type ToolCall} from '../hooks';
import {ENGINE_HOME_SUFFIX, engineHome, eventLine, RunnerLock, terminalEvent, VERIFY_RUN_VAR, workerIdentity, workerWorktree, type TerminalEvent} from '../loop';
import type {Command} from './command';

/** What the hook reads of the world, so a test hands in its own. */
export interface HookIo {
  /** Runs a git command in `cwd`; null when it fails. */
  git(cwd: string, args: string): string | null;
  readFile(path: string): string | null;
  engineAlive(loopRoot: string, config: WorkloopConfig): boolean;
  appendEvent(loopRoot: string, config: WorkloopConfig, event: TerminalEvent): void;
}

export interface HookInput extends HookPayload {
  cwd?: unknown;
}

export interface HookRun {
  decision: HookDecision;
  role: 'worker' | 'supervisor' | 'none';
  /** Why a refused call was not recorded, when it was not. */
  recordError?: string;
}

function nearestRoot(start: string): string | null {
  let dir = start;
  for (;;) {
    if (isProjectRoot(dir)) return dir;
    if (dir === dirname(dir)) return null;
    dir = dirname(dir);
  }
}

/** The main checkout of the repository `cwd` is in: a worktree's shares its git directory with it. */
function loopRootOf(io: HookIo, cwd: string, fallback: string): string {
  const common = io.git(cwd, 'rev-parse --path-format=absolute --git-common-dir');
  const root = common ? dirname(common.trim()) : null;
  return root && isProjectRoot(root) ? root : fallback;
}

/** The policy the loop's checkout holds; a missing or broken one is the default, which `check hooks` reports. */
function policyAt(io: HookIo, loopRoot: string): HookPolicy {
  const text = io.readFile(join(loopRoot, HOOKS_POLICY_PATH));
  if (text === null) return DEFAULT_POLICY;
  try {
    return parseHookPolicy(text);
  } catch {
    return DEFAULT_POLICY;
  }
}

export function statePaths(config: WorkloopConfig): string[] {
  const {state, events, halt, lock, verdicts, checks} = config.paths;
  return [state, events, halt, lock, verdicts, checks, join(dirname(state), 'lease.json'), join(dirname(state), 'events'), engineHome(), ENGINE_HOME_SUFFIX];
}

/** A worker outside any project may still `cd` back into one: a call that only changes directory to a project root or below. */
function returnsToProject(call: ToolCall, cwd: string, env: Record<string, string | undefined>): boolean {
  if (call.tool_name !== 'Bash' || typeof call.tool_input.command !== 'string') return false;
  const target = /^\s*cd\s+("[^"$`]*"|'[^']*'|[^\s;&|$`"']+)\s*$/.exec(call.tool_input.command)?.[1];
  if (target === undefined) return false;
  const dir = resolve(cwd, target.replace(/^["']|["']$/g, '').replace(/^~(?=\/|$)/, env.HOME ?? '~'));
  return nearestRoot(dir) !== null;
}

/** The most of a script file the hook reads; a larger one is judged by what it can read of it. */
const SCRIPT_READ_LIMIT = 256 * 1024;

/** A regular file's text, at most `limit` bytes of it; null for anything else or what cannot be read. */
export function readRegularFile(path: string, limit: number = SCRIPT_READ_LIMIT): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    if (!fstatSync(fd).isFile()) return null;
    const buffer = Buffer.alloc(limit);
    const n = readSync(fd, buffer, 0, limit, 0);
    return buffer.subarray(0, n).toString('utf-8');
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** The values of every credential variable in the hook's environment, whose text must not reach the event log. */
function secretValues(config: WorkloopConfig, env: Record<string, string | undefined>): string[] {
  const {github} = config.credentials;
  const names = [...REDACTED_VARIABLES, github.variable, github.read_variable, github.app_key_variable];
  return names.map(n => env[n]).filter((v): v is string => typeof v === 'string' && v !== '');
}

/** One hook call: the role from the environment, the facts from the checkout, the decision, and a refusal recorded. */
export function runHook(input: HookInput, env: Record<string, string | undefined>, io: HookIo, now: Date = new Date()): HookRun {
  const allow: HookRun = {decision: {allow: true}, role: 'none'};
  const calls = toolCalls(input);
  if (calls.length === 0) return allow;
  const cwd = typeof input.cwd === 'string' && isAbsolute(input.cwd) ? input.cwd : process.cwd();
  const worker = workerIdentity(env);
  const projectRoot = nearestRoot(cwd);
  if (projectRoot === null) {
    if (!worker || calls.every(call => returnsToProject(call, cwd, env))) return allow;
    return {decision: {allow: false, rule: NO_PROJECT_RULE, message: ruleMessage(NO_PROJECT_RULE, 'main'), command: cwd}, role: 'worker'};
  }
  const loopRoot = loopRootOf(io, cwd, projectRoot);
  const config = loadConfig(loopRoot);
  if (!worker) {
    const facts = {engineAlive: io.engineAlive(loopRoot, config), cwd, loopRoot, worktreesDir: join(loopRoot, dirname(config.paths.state), 'worktrees')};
    const refused = calls.map(call => decideSupervisor(call, facts)).find(d => !d.allow);
    return {decision: refused ?? {allow: true}, role: 'supervisor'};
  }
  const branch = io.git(cwd, 'branch --show-current')?.trim() || null;
  const policy = policyAt(io, loopRoot);
  const worktree = workerWorktree(env);
  const facts = {
    verifier: Boolean(env[VERIFY_RUN_VAR]),
    baseBranch: config.base_branch,
    stateBranch: config.state.branch,
    cwd,
    readFile: (path: string) => io.readFile(path),
    roots: [...new Set([projectRoot, loopRoot])],
    currentBranch: branch,
    trackerHosts: workerBlockedHosts(config),
    statePaths: statePaths(config),
    ...(worktree ? {worktree: {path: worktree, loopRoot, cwd}} : {}),
  };
  const decision = calls.map((call: ToolCall) => decideWorker(policy, call, facts)).find(d => !d.allow) ?? {allow: true as const};
  if (decision.allow) return {decision, role: 'worker'};
  try {
    io.appendEvent(loopRoot, config, terminalEvent('worker_denied', worker.iteration, worker.ticket, `${decision.rule}: ${redact(decision.command, secretValues(config, env))}`, now));
    return {decision, role: 'worker'};
  } catch (e) {
    return {decision, role: 'worker', recordError: (e as Error).message};
  }
}

export const realHookIo: HookIo = {
  git(cwd, args) {
    try {
      return execSync(`git ${args}`, {cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore']});
    } catch {
      return null;
    }
  },
  readFile: path => readRegularFile(path),
  engineAlive: (loopRoot, config) => new RunnerLock(resolve(loopRoot, config.paths.lock)).liveHolder() !== null,
  appendEvent(loopRoot, config, event) {
    const store = config.state.home === 'branch' ? gitStateStore({repo: loopRoot, branch: config.state.branch, tmpDir: join(loopRoot, config.paths.tmp)}) : localStateFor(loopRoot, config);
    store.appendEvent(eventLine(event), new Date(event.at));
  },
};

export const hook: Command = {
  name: 'hook',
  needs: 'none',
  flags: [],
  help: `  hook             The harness's PreToolUse hook: reads the tool call as JSON on stdin and exits 2
                   with what to do instead when the call breaks .forger/hooks.json (a worker) or, while
                   an engine is alive, changes git state in the loop's checkout (anyone else).
                   A worker's refusal is recorded as a worker_denied event. A worker's call the hook cannot
                   read is refused too; the harness's hook line also refuses a worker's call when the hook
                   cannot run`,
  run(ctx) {
    const env = ctx.deps.env ?? process.env;
    let input: HookInput;
    try {
      input = JSON.parse(ctx.deps.stdin?.() ?? readFileSync(0, 'utf-8')) as HookInput;
    } catch {
      if (workerIdentity(env)) {
        ctx.err('forger hook: the tool call was not JSON, so it cannot be judged; the call is refused');
        ctx.setExitCode(2);
      }
      return;
    }
    const result = runHook(input, env, realHookIo);
    if (result.recordError) ctx.err(`forger hook: the refusal was not recorded: ${result.recordError}`);
    if (!result.decision.allow) {
      ctx.err(result.decision.message);
      ctx.setExitCode(2);
    }
  },
};
