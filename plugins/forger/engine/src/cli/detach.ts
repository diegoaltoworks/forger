import {spawn} from 'child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'fs';
import {dirname, join} from 'path';

import {PLUGIN_COPY, credentialPlan, describeStart, dockerCheck, findHarness, parseEngineStart, planDetach, type EngineStart} from '../adapters';
import type {CommandContext} from './command';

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
  const spawnSession = ctx.deps.spawnSession ?? spawnInOwnSession;
  const pid = spawnSession([process.argv[0] ?? process.execPath, join(pluginRoot, 'bin', 'work.ts'), 'run', '--continuous'], projectRoot);
  record(ctx, {mode: 'session', pid});
  console.log(`engine started in its own session, pid ${pid}`);
}

/** A new session and process group, with no stdio tied to this one, so ending the caller's session leaves it running. */
export function spawnInOwnSession(argv: string[], cwd: string): number {
  const [command = '', ...args] = argv;
  const child = spawn(command, args, {cwd, detached: true, stdio: 'ignore'});
  child.unref();
  return child.pid ?? 0;
}
