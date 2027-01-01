import {spawn} from 'child_process';
import {randomBytes} from 'crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'fs';
import {dirname, join} from 'path';

import {PLUGIN_COPY, credentialPlan, describeStart, dockerCheck, findHarness, parseEngineStart, planDetach, planSpawn, scopeArgv, type EngineStart, type SpawnFacts} from '../adapters';
import type {CommandContext} from './command';
import {exitCodeOf} from '../ports';

const ENGINE_START_FILE = 'engine-start.json';

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function startFile(ctx: Pick<CommandContext, 'projectRoot' | 'config'>): string {
  return join(ctx.projectRoot, ctx.config.paths.output, ENGINE_START_FILE);
}

export function readEngineStart(ctx: Pick<CommandContext, 'projectRoot' | 'config'>): EngineStart | null {
  const file = startFile(ctx);
  return parseEngineStart(existsSync(file) ? readFileSync(file, 'utf-8') : null);
}

export function engineStartLine(ctx: Pick<CommandContext, 'projectRoot' | 'config'>): string {
  return `engine start: ${describeStart(readEngineStart(ctx))}`;
}

function record(ctx: CommandContext, start: EngineStart): void {
  const file = startFile(ctx);
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file, JSON.stringify(start) + '\n');
}

/** Starts the engine so it outlives this session. Sets a failing exit code when it cannot. */
export function detachEngine(ctx: CommandContext): void {
  const {config, pluginRoot, projectRoot} = ctx;
  const run = ctx.capture();
  const dockerUp = dockerCheck(run('docker info --format {{.ServerVersion}}')).ok;
  const origin = run('git remote get-url origin').stdout.trim();
  const plan = credentialPlan(config, findHarness(config.harness));
  const passthrough = [...plan.variables, 'GH_TOKEN'].filter(v => process.env[v] !== undefined);
  const decided = planDetach({sandbox: config.sandbox, dockerUp, origin, baseBranch: config.base_branch, image: config.sandbox_engine_image, passthrough});
  if (decided.kind === 'refused') {
    console.error(`Not starting: ${decided.reason}.`);
    process.exitCode = 1;
    return;
  }
  if (decided.kind === 'container') {
    const existing = run(`docker inspect -f '{{.State.Running}}' ${shellQuote(decided.name)}`);
    if (existing.exitCode === 0 && existing.stdout.trim() === 'true') {
      console.error(`Not starting: the engine container ${decided.name} is already running.`);
      process.exitCode = 1;
      return;
    }
    run(`docker rm -f ${shellQuote(decided.name)}`);
    const steps: [string, string][] = [
      ['docker create', `docker ${decided.args.map(shellQuote).join(' ')}`],
      ['copying the plugin into the container', `docker cp ${shellQuote(pluginRoot)} ${shellQuote(`${decided.name}:${PLUGIN_COPY}`)}`],
      ['docker start', `docker start ${shellQuote(decided.name)}`],
    ];
    for (const [what, command] of steps) {
      const done = run(command);
      if (done.exitCode !== 0) {
        run(`docker rm -f ${shellQuote(decided.name)}`);
        console.error(`Not starting: ${what} failed: ${done.stderr || done.stdout}`);
        process.exitCode = 1;
        return;
      }
    }
    record(ctx, {mode: 'container', name: decided.name, image: decided.image});
    console.log(`engine started in container ${decided.name}`);
    return;
  }
  const started = startDetached(ctx, 'engine', [process.argv[0] ?? process.execPath, join(pluginRoot, 'bin', 'work.ts'), 'run', '--continuous'], projectRoot);
  record(ctx, started.unit === null ? {mode: 'session', pid: started.pid} : {mode: 'scope', pid: started.pid, unit: started.unit});
  console.log(`engine started ${started.how}, pid ${started.pid}${started.why}`);
}

export type Service = NonNullable<CommandContext['deps']['service']>;

export function realService(argv: string[]) {
  try {
    const out = Bun.spawnSync(argv, {stdout: 'pipe', stderr: 'pipe'});
    return {exitCode: exitCodeOf(out.exitCode), stdout: out.stdout.toString(), stderr: out.stderr.toString()};
  } catch (err) {
    return {exitCode: 127, stdout: '', stderr: (err as Error).message};
  }
}

/** Whether lingering is on for the user: without it a systemd user manager stops at logout and starts no unit at boot. */
export function lingering(service: Service, user: string): boolean {
  const out = service(['loginctl', 'show-user', user, '--property=Linger']);
  return out.exitCode === 0 && out.stdout.trim() === 'Linger=yes';
}

function spawnFacts(ctx: CommandContext): SpawnFacts {
  const platform = ctx.deps.platform ?? process.platform;
  const uid = process.getuid?.() ?? 0;
  if (platform !== 'linux') return {platform, uid, cgroup: null, lingering: false, scopeProbe: false};
  const service = ctx.deps.service ?? realService;
  const cgroup = service(['cat', '/proc/self/cgroup']);
  return {
    platform,
    uid,
    cgroup: cgroup.exitCode === 0 ? cgroup.stdout : null,
    lingering: lingering(service, String(uid)),
    // `is-system-running` also fails on a host that is only degraded, so a real scope is the probe.
    scopeProbe: service(['systemd-run', '--user', '--scope', '--quiet', 'true']).exitCode === 0,
  };
}

export interface Detached {
  pid: number;
  /** The systemd scope holding the process; null for a plain session. */
  unit: string | null;
  /** How it started, for the line the command prints. */
  how: string;
  /** Why it has no scope of its own, as a suffix for that line. */
  why: string;
}

/** Starts the engine, the supervisor or an update where ending the caller leaves it running. */
export function startDetached(ctx: CommandContext, role: 'engine' | 'supervisor' | 'update', argv: string[], cwd: string): Detached {
  const spawnSession = ctx.deps.spawnSession ?? spawnInOwnSession;
  const plan = planSpawn(spawnFacts(ctx));
  if (plan.kind === 'session') return {pid: spawnSession(argv, cwd), unit: null, how: 'in its own session', why: ` (no systemd scope: ${plan.reason})`};
  const name = `forger-${role}-${randomBytes(4).toString('hex')}`;
  const unit = `${name}.scope`;
  return {pid: spawnSession(scopeArgv(name, argv), cwd), unit, how: `in its own systemd scope ${unit}`, why: ''};
}

/** A new session and process group, with no stdio tied to this one, so ending the caller's session leaves it running. */
function spawnInOwnSession(argv: string[], cwd: string): number {
  const [command = '', ...args] = argv;
  const child = spawn(command, args, {cwd, detached: true, stdio: 'ignore'});
  child.unref();
  return child.pid ?? 0;
}
