/**
 * `forger install --restart`: moves this project, or with `--all` every project
 * on the machine, to a version under running loops. Another project's tracker,
 * loop and repository are touched only with `--all`. The caller only starts a process of its own and follows its log; that
 * process writes a record of what it is about to pause and stop, so a later run
 * can finish what a dead one left.
 */

import {appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {homedir, hostname} from 'os';
import {dirname, join} from 'path';

import {loadConfig} from '../../config';
import {RunnerLock, pidAlive, viewLease, waitForExit} from '../../loop';
import {installedForger, isOlderVersion, readEngineVersion} from '../../packs';
import {LAUNCHD_LABEL, UNIT_NAME, supervisorHolder, unitFile} from '../../supervisor';
import type {CommandContext} from '../command';
import {realService, startDetached} from '../detach';
import {readSupervisorEngine, supervisorLeaseStore} from '../supervise/lease';
import {NO_TAGS, inside, installAll, liveLoops, packsOf, realShell, table, targetTag} from './install';
import {namedEngine} from './pinned';
import {readProjects} from './projects';

/** The halt this command makes; a halt with any other reason is somebody else's and stays. */
const PAUSE_REASON = 'paused for a forger update';
const DONE = 'update done';
const FAILED = 'update failed: ';
const FOLLOW_MS = 500;
const NOT_A_PROJECT = 'install --restart works on the set-up project it runs in; run it inside one, or pass --all for every project on this machine.';

interface Supervisor {
  /** An installed service goes through its service manager; any other was started with `supervise`. */
  kind: 'service' | 'detach';
  pid: number;
  repos: string[];
}

interface Plan {
  /** Loops with no halt of their own, which this update pauses. */
  pause: string[];
  /** Every loop with an engine or a supervisor to stop. */
  loops: string[];
  supervisors: Supervisor[];
  /** Loops that had an engine and no supervisor. */
  engines: string[];
}

interface Record extends Plan {
  version: string;
  pid: number;
  done: string[];
}

interface Skipped {
  repo: string;
  error: string;
}

interface Other {
  repo: string;
  version: string;
}

interface Machine {
  /** The one project being updated; null with `--all`. */
  project: string | null;
  home: string;
  engineDir: string;
  record: string;
  log: string;
  platform: string;
}

const homeOf = (ctx: CommandContext): string => (ctx.deps.env ?? process.env).HOME || homedir();

/** The set-up project the command runs in, null when it runs in none. */
function projectHere(ctx: CommandContext): string | null {
  try {
    return existsSync(join(ctx.projectRoot, '.forger')) ? ctx.projectRoot : null;
  } catch {
    return null;
  }
}

/** The record and log of one project's update are its own, so no other project resumes it. */
function machineOf(ctx: CommandContext, project: string | null): Machine {
  const home = homeOf(ctx);
  const forger = join(home, '.forger');
  const own = project === null ? forger : join(project, ctx.at(project).config.paths.tmp);
  return {project, home, engineDir: join(forger, 'engine'), record: join(own, 'update.json'), log: join(own, 'update.log'), platform: ctx.deps.platform ?? process.platform};
}

const recorded = (m: Machine): string[] => readProjects(m.home).filter(p => existsSync(p));

/** The projects this run works on. */
const scopeOf = (m: Machine): string[] => (m.project === null ? recorded(m) : [m.project]);

/** The projects this run leaves alone, read from local files only. */
function othersOf(m: Machine): Other[] {
  if (m.project === null) return [];
  return recorded(m)
    .filter(repo => realpathSync(repo) !== m.project)
    .map(repo => ({repo, version: (namedEngine(repo) ?? packsOf(repo) ?? 'unknown').replace(/^v/, '')}));
}

const otherLine = (o: Other): string => `left alone: ${o.repo} at ${o.version}; it updates itself`;
const skippedLine = (s: Skipped): string => `skipped, cannot be read: ${s.repo}: ${s.error}`;

function readRecord(m: Machine): Record | null {
  if (!existsSync(m.record)) return null;
  try {
    const v = JSON.parse(readFileSync(m.record, 'utf-8')) as Record;
    return typeof v.version === 'string' && typeof v.pid === 'number' && Array.isArray(v.supervisors) ? v : null;
  } catch {
    return null;
  }
}

function writeRecord(m: Machine, record: Record): void {
  mkdirSync(dirname(m.record), {recursive: true});
  writeFileSync(m.record, JSON.stringify(record, null, 2) + '\n');
}

const service = (ctx: CommandContext) => ctx.deps.service ?? realService;
const uid = (): number => process.getuid?.() ?? 0;

/** The pid of the installed supervisor service when its manager runs it, else null. */
function servicePid(ctx: CommandContext, m: Machine): number | null {
  const kind = m.platform === 'linux' ? 'systemd' : m.platform === 'darwin' ? 'launchd' : null;
  if (kind === null || !existsSync(join(m.home, unitFile(kind)!))) return null;
  const r = service(ctx)(kind === 'systemd' ? ['systemctl', '--user', 'show', UNIT_NAME, '--property=MainPID', '--value'] : ['launchctl', 'print', `gui/${uid()}/${LAUNCHD_LABEL}`]);
  if (r.exitCode !== 0) return null;
  const pid = Number(kind === 'systemd' ? r.stdout.trim() : /\bpid = (\d+)/.exec(r.stdout)?.[1]);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function serviceArgv(m: Machine, verb: 'stop' | 'start'): string[] {
  if (m.platform === 'linux') return ['systemctl', '--user', verb, UNIT_NAME];
  return verb === 'stop' ? ['launchctl', 'bootout', `gui/${uid()}/${LAUNCHD_LABEL}`] : ['launchctl', 'bootstrap', `gui/${uid()}`, join(m.home, unitFile('launchd')!)];
}

/** The live supervisor of this repository on this host: its pid, and the engine commit it loaded. */
function supervisorOf(ctx: CommandContext, repo: string): {pid: number; engine: string | null} | null {
  try {
    const sub = ctx.at(repo);
    const holder = supervisorHolder(viewLease(supervisorLeaseStore(sub).readLease(), new Date(), {host: hostname(), isAlive: pidAlive}));
    if (holder === null || holder.pid === null || holder.host !== hostname()) return null;
    return {pid: holder.pid, engine: readSupervisorEngine(sub)?.version ?? null};
  } catch {
    return null;
  }
}

/** Another project's supervisor, from its local files alone. */
function localSupervisorPid(ctx: CommandContext, repo: string): number | null {
  try {
    const sub = ctx.at(repo);
    const ran = readSupervisorEngine(sub);
    if (ran !== null && pidAlive(ran.pid)) return ran.pid;
    return sub.config.state.home === 'branch' ? null : (supervisorOf(ctx, repo)?.pid ?? null);
  } catch {
    return null;
  }
}

/** Why this run may not go on without touching a project it cannot or must not touch; null when it may. */
function blockedBy(ctx: CommandContext, m: Machine, tag: string, plan: Plan, skipped: Skipped[]): string | null {
  const sh = ctx.deps.shell ?? realShell;
  const moves = existsSync(join(m.engineDir, '.git')) && sh(['git', '-C', m.engineDir, 'describe', '--tags', '--exact-match']).stdout.trim() !== tag;
  const onEngine = (repos: string[]) => (moves ? liveLoops(repos).filter(l => l.folder !== null && inside(l.folder, m.engineDir)).map(l => l.repo) : []);
  if (m.project === null) {
    const held = onEngine(skipped.map(s => s.repo));
    return held.length === 0 ? null : `Will not move ${m.engineDir}: a loop runs from it in ${held.join(', ')}, which cannot be read and so cannot be paused.`;
  }
  const others = othersOf(m).map(o => o.repo);
  const theirs = others.map(repo => ({repo, pid: localSupervisorPid(ctx, repo)})).filter(s => s.pid !== null);
  const shared = theirs.filter(t => plan.supervisors.some(s => s.pid === t.pid)).map(t => t.repo);
  const ownWay = `To update this project alone, name its engine version (.forger/engine-version, then forger install --engine ${tag}). The owner of the machine can run install --restart --all.`;
  if (shared.length > 0) return `Will not stop the supervisor of this project: it also runs ${shared.join(', ')}. ${ownWay}`;
  const supervised = moves ? theirs.map(t => t.repo).filter(repo => namedEngine(repo) === null) : [];
  const held = [...new Set([...onEngine(others), ...supervised])];
  return held.length === 0 ? null : `Will not move ${m.engineDir}: another project runs from it: ${held.join(', ')}. ${ownWay}`;
}

function runningPid(ctx: CommandContext, m: Machine, s: Supervisor): number | null {
  if (s.kind === 'service') return servicePid(ctx, m);
  for (const repo of s.repos) {
    const found = supervisorOf(ctx, repo);
    if (found !== null) return found.pid;
  }
  return null;
}

function haltOf(ctx: CommandContext, repo: string): {halted: boolean; ours: boolean} {
  const sub = ctx.at(repo);
  const halted = sub.runner.statusReport().halted;
  const state = sub.stateStore.readState();
  return {halted, ours: halted && state !== null && (JSON.parse(state) as {last_error?: string}).last_error === PAUSE_REASON};
}

const errorLine = (err: unknown): string => (err as Error).message.split('\n')[0]!;

function oursIn(ctx: CommandContext, repo: string): boolean {
  try {
    return haltOf(ctx, repo).ours;
  } catch {
    return false;
  }
}

function discover(ctx: CommandContext, m: Machine): {plan: Plan; stale: boolean; skipped: Skipped[]} {
  const projects = scopeOf(m);
  const skipped: Skipped[] = [];
  const skip = (repo: string, err: unknown): false => (skipped.push({repo, error: errorLine(err)}), false);
  const readable = (repo: string) => !skipped.some(s => s.repo === repo);
  if (m.project === null) {
    for (const repo of projects) {
      try {
        loadConfig(repo);
      } catch (err) {
        skip(repo, err);
      }
    }
  }
  const all = liveLoops(projects);
  // A loop whose engine runs from another folder belongs to another install, its supervisor included.
  const foreign = new Set(all.filter(l => l.folder !== null && !inside(l.folder, m.engineDir)).map(l => l.repo));
  const mine = all.filter(l => l.folder !== null && inside(l.folder, m.engineDir));
  const sh = ctx.deps.shell ?? realShell;
  const head = existsSync(join(m.engineDir, '.git')) ? sh(['git', '-C', join(m.engineDir, 'plugins', 'forger'), 'rev-parse', '--short', 'HEAD']).stdout.trim() : '';
  const fromService = servicePid(ctx, m);
  const supervisors: Supervisor[] = [];
  let stale = false;
  for (const repo of projects) {
    const found = foreign.has(repo) || namedEngine(repo) !== null ? null : supervisorOf(ctx, repo);
    if (found === null) continue;
    if (head !== '' && found.engine !== head) stale = true;
    const known = supervisors.find(s => s.pid === found.pid);
    if (known) known.repos.push(repo);
    else supervisors.push({kind: found.pid === fromService ? 'service' : 'detach', pid: found.pid, repos: [repo]});
  }
  if (m.project === null && fromService !== null && !supervisors.some(s => s.pid === fromService)) supervisors.push({kind: 'service', pid: fromService, repos: []});
  const supervised = new Set(supervisors.flatMap(s => s.repos));
  const loops = [...new Set([...mine.map(l => l.repo), ...supervised])];
  const pause = loops.filter(repo => {
    try {
      const halt = haltOf(ctx, repo);
      return !halt.halted || halt.ours;
    } catch (err) {
      if (m.project !== null) throw err;
      return skip(repo, err);
    }
  });
  const plan: Plan = {
    pause,
    loops: loops.filter(readable),
    supervisors: supervisors.filter(s => s.repos.length === 0 || s.repos.some(readable)),
    engines: mine.map(l => l.repo).filter(r => !supervised.has(r) && readable(r)),
  };
  return {plan, stale, skipped};
}

/** What is not at the version: nothing, only the packs of set-up repositories, or the engine, the plugin, a loop or a supervisor. */
function behind(ctx: CommandContext, m: Machine, tag: string, projects: string[], staleSupervisor: boolean): 'nothing' | 'packs' | 'machine' {
  const sh = ctx.deps.shell ?? realShell;
  const version = tag.slice(1);
  if (!existsSync(join(m.engineDir, '.git')) || sh(['git', '-C', m.engineDir, 'describe', '--tags', '--exact-match']).stdout.trim() !== tag) return 'machine';
  if (staleSupervisor) return 'machine';
  if (sh(['claude', '--version']).exitCode === 0 && installedForger(m.home)?.version !== version) return 'machine';
  if (liveLoops(projects).some(l => l.folder !== null && inside(l.folder, m.engineDir) && readEngineVersion(l.folder) !== version)) return 'machine';
  const packsBehind = projects.some(repo => {
    const packs = namedEngine(repo) === null ? packsOf(repo) : null;
    return packs !== null && isOlderVersion(packs, version);
  });
  return packsBehind ? 'packs' : 'nothing';
}

function merge(old: Record, now: Plan): Plan {
  const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  const repos = new Set(old.supervisors.flatMap(s => s.repos));
  const added = now.supervisors.filter(s => !old.supervisors.some(o => o.pid === s.pid || (o.kind === 'service' && s.kind === 'service') || s.repos.some(r => repos.has(r))));
  const supervisors = [...old.supervisors, ...added];
  const supervised = new Set(supervisors.flatMap(s => s.repos));
  return {pause: union(old.pause, now.pause), loops: union(old.loops, now.loops), supervisors, engines: union(old.engines, now.engines).filter(r => !supervised.has(r))};
}

function stepsOf(plan: Plan, version: string): string[] {
  return [
    ...plan.pause.map(r => `pause the loop in ${r} and wait for its ticket to end`),
    ...plan.supervisors.map(s => (s.kind === 'service' ? `stop the supervisor service (pid ${s.pid})` : `stop the supervisor pid ${s.pid} of ${s.repos.join(', ')}`)),
    `bring the engine, launcher, plugin and packs to ${version}`,
    ...plan.pause.map(r => `clear this update's pause in ${r}`),
    ...plan.supervisors.map(s => (s.kind === 'service' ? 'start the supervisor service' : `start the supervisor of ${s.repos.join(', ')}`)),
    ...plan.engines.map(r => `start the engine in ${r}`),
  ];
}

const clock = (ctx: CommandContext) => ({
  sleep: ctx.deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms))),
  now: ctx.deps.now ?? Date.now,
});

/** Pauses the loops and stops the supervisors; the text of what did not end in time, else null. */
async function stopAll(ctx: CommandContext, m: Machine, plan: Plan, say: (line: string) => void): Promise<string | null> {
  const timeout = parseInt(ctx.values.timeout as string, 10) * 1000;
  say(`loops: ${plan.loops.join(', ') || 'none'}`);
  for (const repo of plan.pause) {
    say(`pause ${repo}`);
    ctx.at(repo).runner.halt(PAUSE_REASON);
  }
  for (const repo of plan.loops) {
    const pid = new RunnerLock(join(repo, ctx.at(repo).config.paths.lock)).liveHolder();
    if (pid !== null && !(await waitForExit(pid, timeout, clock(ctx)))) return `pause: the engine in ${repo} (pid ${pid}) is still running after ${ctx.values.timeout}s`;
  }
  for (const s of plan.supervisors) {
    // A recorded pid can have gone to another program, so only one that holds a loop now is signalled.
    const pid = runningPid(ctx, m, s);
    if (pid === null) continue;
    say(`stop the supervisor pid ${pid}`);
    if (s.kind === 'service') {
      const r = service(ctx)(serviceArgv(m, 'stop'));
      if (r.exitCode !== 0) return `stop the supervisor service: ${(r.stderr || r.stdout).trim() || `exit ${r.exitCode}`}`;
    } else process.kill(pid, 'SIGTERM');
    if (!(await waitForExit(pid, timeout, clock(ctx)))) return `stop the supervisor: pid ${pid} is still running after ${ctx.values.timeout}s`;
  }
  return null;
}

/**
 * Clears this update's pauses, then starts what it stopped. The pauses go first:
 * an engine will not run over a halt, and a supervisor would report one to the owner.
 */
function startAll(ctx: CommandContext, m: Machine, plan: Plan, say: (line: string) => void): string[] {
  const sh = ctx.deps.shell ?? realShell;
  const work = join(m.engineDir, 'plugins', 'forger', 'bin', 'work.ts');
  const problems: string[] = [];
  const attempt = (what: string, argv: string[], run: () => {exitCode: number; stdout: string; stderr: string}) => {
    say(what);
    const r = run();
    if (r.exitCode !== 0) problems.push(`${what} (${argv.join(' ')}): ${(r.stderr || r.stdout).trim() || `exit ${r.exitCode}`}`);
  };
  for (const repo of plan.pause) {
    if (!oursIn(ctx, repo)) continue;
    say(`clear the pause in ${repo}`);
    ctx.at(repo).runner.clearHalt('halt_cleared', null, {cause: null, notADefect: PAUSE_REASON});
  }
  for (const s of plan.supervisors) {
    if (runningPid(ctx, m, s) !== null) continue;
    if (s.kind === 'service') {
      const argv = serviceArgv(m, 'start');
      attempt('start the supervisor service', argv, () => service(ctx)(argv));
    } else {
      const argv = ['bun', work, 'supervise', '--repos', s.repos.join(','), '--detach'];
      attempt(`start the supervisor of ${s.repos.join(', ')}`, argv, () => sh(argv, s.repos[0]));
    }
  }
  for (const repo of plan.engines) {
    if (new RunnerLock(join(repo, ctx.at(repo).config.paths.lock)).liveHolder() !== null || haltOf(ctx, repo).halted) continue;
    const argv = ['bun', work, 'run', '--continuous', '--detach'];
    attempt(`start the engine in ${repo}`, argv, () => sh(argv, repo));
  }
  return problems;
}

/** The update itself, in its own process: everything it says goes to the log. */
async function runUpdate(ctx: CommandContext, m: Machine): Promise<void> {
  const say = (line: string): void => appendFileSync(m.log, `${line}\n`);
  const fail = (message: string): void => {
    say(`${FAILED}${message}`);
    ctx.setExitCode(1);
  };
  mkdirSync(dirname(m.log), {recursive: true});
  const old = readRecord(m);
  if (old !== null && old.pid !== process.pid && pidAlive(old.pid)) return fail(`an update already runs, pid ${old.pid}`);
  const tag = old ? `v${old.version}` : targetTag(ctx.deps.shell ?? realShell, ctx.values.version);
  if (tag === null) return fail(NO_TAGS);
  let record: Record | null = null;
  try {
    const {plan: found, skipped} = discover(ctx, m);
    for (const s of skipped) say(skippedLine(s));
    for (const o of othersOf(m)) say(otherLine(o));
    const blocked = blockedBy(ctx, m, tag, found, skipped);
    if (blocked !== null) return fail(blocked);
    record = {version: tag.slice(1), pid: process.pid, done: old?.done ?? [], ...(old ? merge(old, found) : found)};
    writeRecord(m, record);
    const done = (step: string) => {
      record!.done.push(step);
      writeRecord(m, record!);
    };

    let failure = await stopAll(ctx, m, record, say);
    if (failure === null) {
      done('stopped');
      say(`install ${record.version}`);
      const installed = installAll(ctx, tag, true, scopeOf(m).filter(p => !skipped.some(s => s.repo === p)));
      if (installed.ok) {
        for (const line of table(installed.parts)) say(line);
        done('installed');
      } else failure = `install: ${installed.error}`;
    }
    const problems = startAll(ctx, m, record, say);
    // A record is kept while something is still stopped, so the next run starts it.
    if (problems.length === 0) rmSync(m.record, {force: true});
    const all = [...(failure === null ? [] : [failure]), ...problems];
    if (all.length > 0) return fail(all.join('; '));
    say(DONE);
  } catch (err) {
    const problems = record ? startAll(ctx, m, record, say) : [];
    if (problems.length === 0) rmSync(m.record, {force: true});
    fail([(err as Error).message, ...problems].join('; '));
  }
}

/** Prints the log as it grows until the update says how it ended or its process is gone. */
async function follow(ctx: CommandContext, m: Machine, pid: number): Promise<void> {
  const json = ctx.values.json === true;
  const lines: string[] = [];
  if (!json) ctx.out(`update running, pid ${pid}, log ${m.log}`);
  for (;;) {
    // Looked at before the read, so a process that ends in between has its last lines read.
    const alive = pidAlive(pid);
    const text = existsSync(m.log) ? readFileSync(m.log, 'utf-8') : '';
    const fresh = text.split('\n').slice(0, -1).slice(lines.length);
    lines.push(...fresh);
    if (!json) for (const line of fresh) ctx.out(line);
    const end = lines.find(l => l === DONE || l.startsWith(FAILED));
    if (end !== undefined || !alive) {
      const error = end === DONE ? null : (end?.slice(FAILED.length) ?? `the update process ended early; run ${m.project === null ? 'install --restart --all' : 'install --restart'} again to finish it`);
      if (json) ctx.out(JSON.stringify({pid, log: m.log, ok: error === null, ...(error === null ? {} : {error}), lines}));
      else if (end === undefined) ctx.err(String(error));
      if (error !== null) ctx.setExitCode(1);
      return;
    }
    await clock(ctx).sleep(FOLLOW_MS);
  }
}

/** A project that names its engine version is moved by changing that name; only its packs can be behind it. */
function pinned(ctx: CommandContext, m: Machine, named: string): void {
  const version = named.replace(/^v/, '');
  const packs = packsOf(m.project!);
  const state = packs !== null && isOlderVersion(packs, version) ? 'packs' : 'nothing';
  const others = othersOf(m);
  if (ctx.values.json) {
    ctx.out(JSON.stringify({version, unchanged: state === 'nothing', behind: state, loops: [], supervisors: [], steps: [], unfinished: null, others}));
    return;
  }
  ctx.out([`this project names engine ${named} and runs it; to move it, change .forger/engine-version, run forger install --engine, then /forger:update`, ...others.map(otherLine)].join('\n'));
}

function dryRun(ctx: CommandContext, m: Machine, tag: string): void {
  const {plan, stale, skipped} = discover(ctx, m);
  const old = readRecord(m);
  const unfinished = old ? {version: old.version, running: pidAlive(old.pid), pid: old.pid, paused: old.pause.filter(r => oursIn(ctx, r)), stopped: old.supervisors.filter(s => runningPid(ctx, m, s) === null).flatMap(s => (s.kind === 'service' ? ['the supervisor service'] : s.repos)), engines: old.engines} : null;
  const state = old === null ? behind(ctx, m, tag, scopeOf(m), stale) : 'machine';
  const unchanged = state === 'nothing';
  const version = old?.version ?? tag.slice(1);
  const next = old ? merge(old, plan) : plan;
  const blocked = unchanged ? null : blockedBy(ctx, m, tag, next, skipped);
  const steps = unchanged || blocked !== null ? [] : stepsOf(next, version);
  const others = othersOf(m);
  const every = m.project === null ? null : readRecord(machineOf(ctx, null));
  if (ctx.values.json) {
    ctx.out(JSON.stringify({version, unchanged, behind: state, loops: plan.loops, supervisors: plan.supervisors, steps, unfinished, others, skipped, ...(blocked === null ? {} : {blocked}), ...(every === null ? {} : {unfinished_all: {version: every.version, pid: every.pid}})}));
    return;
  }
  const lines = unchanged ? [`everything is at ${version}; nothing to do`] : [`forger ${version}, loops: ${plan.loops.join(', ') || 'none'}`, ...(blocked === null ? steps.map((s, i) => `${i + 1}. ${s}`) : [blocked])];
  if (unfinished) lines.push(`unfinished update to ${unfinished.version} (pid ${unfinished.pid}, ${unfinished.running ? 'running' : 'dead'}); still paused: ${unfinished.paused.join(', ') || 'none'}; still stopped: ${unfinished.stopped.join(', ') || 'none'}`);
  if (every !== null) lines.push(`an update of every project to ${every.version} is unfinished; install --restart --all finishes it`);
  lines.push(...skipped.map(skippedLine), ...others.map(otherLine));
  ctx.out(lines.join('\n'));
}

export async function restartInstall(ctx: CommandContext): Promise<void> {
  const fail = (message: string): void => {
    if (ctx.values.json) ctx.out(JSON.stringify({error: message}));
    else ctx.err(message);
    ctx.setExitCode(1);
  };
  const all = ctx.values.all === true;
  const project = all ? null : projectHere(ctx);
  if (!all && project === null) return fail(NOT_A_PROJECT);
  const m = machineOf(ctx, project);
  if (ctx.values['run-update']) return runUpdate(ctx, m);
  const old = readRecord(m);
  const dry = ctx.values['dry-run'] === true;
  if (!dry && old !== null && pidAlive(old.pid)) return follow(ctx, m, old.pid);
  const every = project === null ? null : readRecord(machineOf(ctx, null));
  if (!dry && every !== null && pidAlive(every.pid)) return fail(`an update of every project runs, pid ${every.pid}; run install --restart again after it ends`);
  const named = project === null ? null : namedEngine(project);
  if (named !== null) return pinned(ctx, m, named);
  const tag = old ? `v${old.version}` : targetTag(ctx.deps.shell ?? realShell, ctx.values.version);
  if (tag === null) return fail(NO_TAGS);
  if (dry) return dryRun(ctx, m, tag);
  if (old === null) {
    const found = discover(ctx, m);
    if (behind(ctx, m, tag, scopeOf(m), found.stale) === 'nothing') {
      const others = othersOf(m);
      ctx.out(ctx.values.json ? JSON.stringify({version: tag.slice(1), unchanged: true, others}) : [`everything is at ${tag.slice(1)}; nothing to do`, ...others.map(otherLine)].join('\n'));
      return;
    }
    const blocked = blockedBy(ctx, m, tag, found.plan, found.skipped);
    if (blocked !== null) return fail(blocked);
  }
  mkdirSync(dirname(m.log), {recursive: true});
  writeFileSync(m.log, '');
  const argv = [process.argv[0]!, join(ctx.pluginRoot, 'bin', 'work.ts'), 'install', '--restart', '--run-update', '--version', tag.slice(1), '--timeout', String(ctx.values.timeout)];
  if (all) argv.push('--all');
  if (ctx.values.dir) argv.push('--dir', ctx.values.dir);
  const {pid} = startDetached(ctx, 'update', argv, project ?? m.home);
  if (pid <= 0) return fail('could not start the update process');
  return follow(ctx, m, pid);
}
