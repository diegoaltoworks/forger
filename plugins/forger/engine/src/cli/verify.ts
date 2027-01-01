import {realpathSync} from 'fs';
import {join} from 'path';
import {randomUUID} from 'crypto';

import {agentFor, execCapture, findHarness, sandboxFor, sandboxSite, slcrProvider} from '../adapters';
import {CONFIG_FILE, detectLayout, publishesVerifyStatus, queueHome, resolveModel, ticketNaming} from '../config';
import {appendMark, runCommandsFile, shellQuote, issueOfTicket, awaitCleanEngine, engineChangedMessage, engineChanges, eventLine, flakyReason, loopRootOf, otherEngine, otherEngineMessage, otherEngineReason, otherEngineRun, terminalEvent, ticketFlaky, verdictsHome, verifierTier, sandboxCopyCommand, verifyPr, workerIdentity, type Mark, type VerifyResult} from '../loop';
import type {Sandbox, StatusEvent} from '../ports';
import {titleReader} from '../tracker';
import type {Command, CommandContext} from './command';

const realOrAsWritten = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/**
 * Refuses `verify` or `merge` run by a worker from another engine than the one that started it:
 * sets exit 1, records `worker_denied` and prints the command to run. True when it refused.
 */
/** Moves the worker's own ticket as the event says; a move that cannot be made is a line on standard error and never a failure. */
export function moveWorkerTicket(ctx: CommandContext, event: StatusEvent, pr?: string): void {
  const issue = issueOfTicket(workerIdentity(ctx.deps.env ?? process.env)?.ticket ?? null);
  if (issue === null) return;
  try {
    for (const line of ctx.tracker().moveStatus(issue, event, pr)) console.error(line);
  } catch (e) {
    console.error(`${event} move: ${(e as Error).message}`);
  }
}

export function refuseOtherEngine(ctx: CommandContext, command: 'verify' | 'merge'): boolean {
  const env = ctx.deps.env ?? process.env;
  const found = otherEngine(env, ctx.pluginRoot, realOrAsWritten);
  if (!found) return false;
  const worker = workerIdentity(env);
  const args = [`--pr ${ctx.values.pr}`, ...(ctx.values.json ? ['--json'] : [])];
  const run = otherEngineRun(command, args, found.startedBy);
  try {
    ctx.stateStore.appendEvent(eventLine(terminalEvent('worker_denied', worker?.iteration ?? 0, worker?.ticket ?? null, otherEngineReason(command, found.engine))), new Date());
  } catch (e) {
    console.error(`${command}: the refusal was not recorded: ${(e as Error).message}`);
  }
  process.exitCode = 1;
  const reason = otherEngineMessage(command, found, run);
  if (ctx.values.json) console.log(JSON.stringify({refused: 'other_engine', engine: found.engine, started_by: found.startedBy, run, reason}));
  else console.error(reason);
  return true;
}

/** The engine hash the loop recorded at start; null when none was. */
function recordedEngineHash(ctx: CommandContext): string | null {
  try {
    const text = ctx.stateStore.readState();
    const hash = text === null ? null : (JSON.parse(text) as {engine_hash?: unknown}).engine_hash;
    return typeof hash === 'string' ? hash : null;
  } catch {
    return null;
  }
}

/**
 * Refuses a decision made from an engine whose source still has uncommitted
 * changes after the wait: sets exit 1, records `engine_changed` and says so. True when it refused.
 */
export async function refuseChangedEngine(ctx: CommandContext, command: 'verify' | 'merge'): Promise<boolean> {
  const sleep = ctx.deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const paths = await awaitCleanEngine(() => engineChanges(ctx.run(), ctx.pluginRoot, recordedEngineHash(ctx)), sleep, ctx.config.limits.engineChangedWaitSeconds);
  if (paths.length === 0) return false;
  const worker = workerIdentity(ctx.deps.env ?? process.env);
  try {
    ctx.stateStore.appendEvent(eventLine(terminalEvent('engine_changed', worker?.iteration ?? 0, worker?.ticket ?? null, `${command}: ${paths.join(', ')}`)), new Date());
  } catch (e) {
    console.error(`${command}: the refusal was not recorded: ${(e as Error).message}`);
  }
  process.exitCode = 1;
  const message = engineChangedMessage(command, paths);
  if (ctx.values.json) console.log(JSON.stringify({refused: 'engine_changed', paths, reason: message}));
  else console.error(message);
  return true;
}

/** Notes when a worker's `verify` or `merge` ran, for the phases of its run; never a failure of the command. */
export function markRun(ctx: CommandContext, mark: Mark): void {
  const worker = workerIdentity(ctx.deps.env ?? process.env);
  if (!worker) return;
  try {
    appendMark(join(loopRootOf(ctx.run(), ctx.projectRoot), ctx.config.paths.output), worker.iteration, mark);
  } catch (e) {
    console.error(`${mark.step}: the time was not recorded: ${(e as Error).message}`);
  }
}

/** Inside a worker's run, the verifier's commands also go to the run's command log. */
function runLogFlag(ctx: CommandContext): string {
  const worker = workerIdentity(ctx.deps.env ?? process.env);
  if (!worker) return '';
  return ` --run-log ${shellQuote(runCommandsFile(join(loopRootOf(ctx.run(), ctx.projectRoot), ctx.config.paths.output), worker.iteration))}`;
}

/** Verifies one PR's head with the project's verifier; shared by `verify` and `recover`. */
export function verifyOne(ctx: CommandContext, pr: number): Promise<VerifyResult> {
  const {config, projectRoot} = ctx;
  const tier = verifierTier(config);
  let made: Sandbox | undefined;
  const sandbox = () => (made ??= ctx.deps.sandbox ?? sandboxFor(config.sandbox, execCapture(projectRoot), sandboxSite(config, projectRoot, ctx.pluginRoot)));
  // A stand-in agent without a stand-in sandbox keeps the copy's commands on the stand-in runner.
  const inCopy = ctx.deps.agent && !ctx.deps.sandbox ? undefined : sandboxCopyCommand(sandbox(), {ref: `pull/${pr}/head`, timeoutMs: config.limits.timeoutMinutes * 60_000, graceMs: config.limits.killGraceSeconds * 1000});
  return verifyPr(ctx.run(), ctx.deps.agent ?? agentFor(findHarness(config.harness), config.model_prices, sandbox()), {
    pr,
    queue: queueHome(config),
    tracker: ctx.tracker(),
    publishStatus: publishesVerifyStatus(config),
    ticketNaming: ticketNaming(config),
    ticketOfTitle: titleReader(config),
    backlogFile: join(projectRoot, config.paths.backlog),
    verdictsDir: verdictsHome(ctx.run(), projectRoot, config.paths.verdicts),
    tmpDir: join(loopRootOf(ctx.run(), projectRoot), config.paths.tmp),
    tier,
    setup: config.verify.setup,
    ciProves: config.verify.ci_proves,
    generated: config.verify.generated,
    configPath: `${detectLayout(projectRoot).dir}/${CONFIG_FILE}`,
    model: resolveModel(tier.model, config.models),
    verifierCommand: 'forger:verify',
    pluginRoot: ctx.pluginRoot,
    timeoutMinutes: config.limits.timeoutMinutes,
    killGraceSeconds: config.limits.killGraceSeconds,
    gates: config.gates,
    inCopy,
    onFlaky: flaky => {
      ctx.stateStore.appendEvent(eventLine(terminalEvent('flaky_gate', 0, null, flakyReason(flaky))), new Date());
      if (ctx.tracker().queue === 'tracker') ticketFlaky(ctx.tracker(), flaky, config.tracker.label);
    },
    checksTimeoutMs: parseInt(ctx.values.timeout as string, 10) * 1000,
    sessionId: randomUUID(),
    engineScript: join(ctx.pluginRoot, 'bin', 'work.ts'),
    runLogged: `bun ${join(ctx.pluginRoot, 'bin', 'work.ts')} run-logged${runLogFlag(ctx)}`,
    verifyNote: `bun ${join(ctx.pluginRoot, 'bin', 'work.ts')} verify-note`,
    warn: message => console.error(message),
    capture: ctx.capture(),
    specReport: dir => slcrProvider({projectRoot: dir, baseBranch: config.base_branch}).report('head'),
  });
}

export const verify: Command = {
  name: 'verify',
  needs: 'config',
  flags: ['json', 'pr', 'timeout'],
  help: `  verify --pr N [--json] [--timeout S]
                   Run a fresh-context verifier on the PR's head (the ticket's criteria, the diff and
                   the gate result, never the worker's claims) and record its verdict per criterion
                   (exit 1 unless every criterion is met); on GitHub it also sets the forger/verify
                   status on the head: success for a pass, failure otherwise. The verifier starts without
                   waiting for the head's CI checks. "Gates green" is decided from them at the end, waiting up to the timeout
                   for unfinished ones. A criterion that only says
                   a forger check command passes is decided by the exit code of the engine's own run of it in the
                   copy, after the base branch is fetched. Decided from the checks too is a criterion that only says a command listed in verify.ci_proves succeeds, which
                   is met when its named checks succeeded on the head. A binary file,
                   or one matching verify.generated, is one line in the verifier's diff (summarised in the JSON). A verdict that is not a pass
                   keeps the copy's command log beside the verdict record (commandLog in the JSON).
                   The verifier reports each judgement as it reaches it (verify-note); when an attempt gives
                   no usable verdict, the next one on the same head judges only the criteria not yet kept.
                   Refuses (exit 1, no verdict, no status) when the engine's own source has uncommitted changes
                   that outlast limits.engineChangedWaitSeconds.
                   A worker that runs it from another engine than the one that started it is refused too
                   (exit 1, worker_denied recorded, the command to run is printed)`,
  async run(ctx) {
    const {values} = ctx;
    const pr = parseInt((values.pr as string | undefined) ?? '', 10);
    if (Number.isNaN(pr)) {
      console.error('Usage: verify --pr N [--json] [--timeout S]');
      process.exitCode = 1;
      return;
    }
    if (refuseOtherEngine(ctx, 'verify') || (await refuseChangedEngine(ctx, 'verify'))) return;
    const from = Date.now();
    markRun(ctx, {step: 'verify-start', at: from});
    let pass = false;
    try {
      const record = await verifyOne(ctx, pr);
      pass = record.decision === 'pass';
      if (record.decision !== 'pass') process.exitCode = 1;
      else moveWorkerTicket(ctx, 'review');
      if (record.status?.error) console.error(`verify: the verdict is recorded but the ${record.status.context} status was not set: ${record.status.error}`);
      console.log(
        values.json
          ? JSON.stringify(record)
          : `PR #${record.pr} at ${record.head.slice(0, 7)}: ${record.decision}${record.status && !record.status.error ? ` (${record.status.context}: ${record.status.state})` : ''}\n${record.entries.map(e => {
              const taken = record.fromChecks?.find(f => f.criterion === e.criterion);
              return `  ${e.criterion}: ${e.verdict}${taken ? ` (taken from the checks ${taken.checks.join(', ')})` : ''}${e.demoted ? ` (${e.demoted})` : ''}`;
            }).join('\n')}${record.summarised ? `\n  summarised, not read: ${record.summarised.join(', ')}` : ''}`
      );
    } catch (e) {
      console.error(`verify: ${(e as Error).message}`);
      process.exitCode = 1;
    } finally {
      markRun(ctx, {step: 'verify', from, to: Date.now(), pass});
    }
  },
};
