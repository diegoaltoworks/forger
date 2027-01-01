import {join} from 'path';
import {randomUUID} from 'crypto';

import {fetchGithubApi, findHarness, postStatusAsApp, sandboxSite} from '../adapters';
import {CONFIG_FILE, detectLayout, publishesVerifyStatus, queueHome, resolveModel, ticketNaming} from '../config';
import {awaitCleanEngine, engineChangedMessage, engineChanges, eventLine, flakyReason, loopRootOf, publishVerdict, sandboxCopyCommand, sealRecord, shellQuote, terminalEvent, ticketFlaky, verdictsHome, VERIFY_STATUS_CONTEXT, verifierTier, verifyPr, workerIdentity, type VerdictRecord, type VerifyOptions, type VerifyResult} from '../loop';
import type {Sandbox} from '../ports';
import {titleReader} from '../tracker';
import type {Command, CommandContext} from './command';
import {countedAgent} from './spend';

/**
 * Refuses `verify` or `merge` for a worker, whose job ends at pull request open
 * and gates green (ADR 0027): sets exit 1 and records `worker_denied`. True when it refused.
 */
export function refuseWorker(ctx: CommandContext, command: 'verify' | 'merge'): boolean {
  const worker = workerIdentity(ctx.deps.env ?? process.env);
  if (!worker) return false;
  try {
    ctx.stateStore.appendEvent(eventLine(terminalEvent('worker_denied', worker.iteration, worker.ticket, `engine-verifies: ${command}`)), new Date());
  } catch (e) {
    ctx.err(`${command}: the refusal was not recorded: ${(e as Error).message}`);
  }
  ctx.setExitCode(1);
  const reason = `${command}: refused. A worker does not ${command}: the engine verifies and merges the pull request after the run. Leave it open with the gates green and end the run with complete`;
  if (ctx.values.json) ctx.out(JSON.stringify({refused: 'worker', reason}));
  else ctx.err(reason);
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
  const paths = await lastingEngineChanges(ctx);
  if (paths.length === 0) return false;
  try {
    ctx.stateStore.appendEvent(eventLine(terminalEvent('engine_changed', 0, null, `${command}: ${paths.join(', ')}`)), new Date());
  } catch (e) {
    ctx.err(`${command}: the refusal was not recorded: ${(e as Error).message}`);
  }
  ctx.setExitCode(1);
  const message = engineChangedMessage(command, paths);
  if (ctx.values.json) ctx.out(JSON.stringify({refused: 'engine_changed', paths, reason: message}));
  else ctx.err(message);
  return true;
}

/** The uncommitted changes of the engine's own source that outlast the configured wait. */
export function lastingEngineChanges(ctx: CommandContext): Promise<string[]> {
  const sleep = ctx.deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  return awaitCleanEngine(() => engineChanges(ctx.run(), ctx.pluginRoot, recordedEngineHash(ctx)), sleep, ctx.config.limits.engineChangedWaitSeconds);
}

/** Posts the status as the project's GitHub App when one is configured; undefined leaves it to the token at hand. */
function statusAsApp(ctx: CommandContext): VerifyOptions['publishAs'] {
  const {github} = ctx.config.credentials;
  if (github.source !== 'app') return undefined;
  return async (head, status) => {
    try {
      const origin = ctx.run()('git remote get-url origin').trim();
      return await postStatusAsApp({github, env: ctx.deps.env ?? process.env, origin, api: ctx.deps.githubApi ?? fetchGithubApi, nowSeconds: Math.floor(Date.now() / 1000)}, head, {...status, context: VERIFY_STATUS_CONTEXT});
    } catch (e) {
      return (e as Error).message;
    }
  };
}

/** Posts a recorded verdict again, for a head whose status an earlier attempt could not set; the reason when it still cannot. */
export async function republish(ctx: CommandContext, record: VerdictRecord): Promise<string | null> {
  const r = await publishVerdict({publishStatus: publishesVerifyStatus(ctx.config), capture: ctx.capture(), publishAs: statusAsApp(ctx)}, record);
  return r.status?.error ?? null;
}

/** Verifies one PR's head with the project's verifier; shared by `verify`, `recover` and the loop, whose `runLog` also gets the verifier's commands. */
export function verifyOne(ctx: CommandContext, pr: number, runLog?: string): Promise<VerifyResult> {
  const {config, projectRoot} = ctx;
  const tier = verifierTier(config);
  let made: Sandbox | undefined;
  const sandbox = () => (made ??= ctx.deps.sandbox ?? ctx.adapters.sandboxFor(config.sandbox, ctx.adapters.execCapture(projectRoot), sandboxSite(config, projectRoot, ctx.pluginRoot)));
  // A stand-in agent without a stand-in sandbox keeps the copy's commands on the stand-in runner.
  const box = ctx.deps.agent && !ctx.deps.sandbox ? undefined : sandbox();
  const inCopy = box && sandboxCopyCommand(box, {ref: `pull/${pr}/head`, timeoutMs: config.limits.timeoutMinutes * 60_000, graceMs: config.limits.killGraceSeconds * 1000});
  // A sandbox that leaves the host has the engine at a path of its own, and no folder of the host to write a run log to.
  const inside = box?.inside;
  const script = join((inside && box?.pluginRoot) ?? ctx.pluginRoot, 'bin', 'work.ts');
  return verifyPr(ctx.run(), countedAgent(ctx, ctx.deps.agent ?? ctx.adapters.agentFor(findHarness(config.harness), config.model_prices, sandbox())), {
    pr,
    queue: queueHome(config),
    tracker: ctx.tracker(),
    publishStatus: publishesVerifyStatus(config),
    baseBranch: config.base_branch,
    ticketNaming: ticketNaming(config),
    ticketOfTitle: titleReader(config),
    backlogFile: join(projectRoot, config.paths.backlog),
    verdictsDir: verdictsHome(ctx.run(), projectRoot),
    seal: record => sealRecord(record),
    publishAs: statusAsApp(ctx),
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
    inside,
    onFlaky: flaky => {
      ctx.stateStore.appendEvent(eventLine(terminalEvent('flaky_gate', 0, null, flakyReason(flaky))), new Date());
      if (ctx.tracker().queue === 'tracker') ticketFlaky(ctx.tracker(), flaky, config.tracker.label);
    },
    checksTimeoutMs: parseInt(ctx.values.timeout as string, 10) * 1000,
    sessionId: randomUUID(),
    engineScript: script,
    runLogged: `bun ${script} run-logged${runLog === undefined || inside ? '' : ` --run-log ${shellQuote(runLog)}`}`,
    verifyNote: `bun ${script} verify-note`,
    warn: message => ctx.err(message),
    capture: ctx.capture(),
    specReport: dir => ctx.adapters.slcrProvider({projectRoot: dir, baseBranch: config.base_branch}).report('head'),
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
                   The gates and the setup command are the base branch's, never the pull request's copy.
                   A worker is refused (exit 1, worker_denied recorded): the engine verifies after the run`,
  async run(ctx) {
    const {values} = ctx;
    const pr = parseInt((values.pr as string | undefined) ?? '', 10);
    if (Number.isNaN(pr)) {
      ctx.err('Usage: verify --pr N [--json] [--timeout S]');
      ctx.setExitCode(1);
      return;
    }
    if (refuseWorker(ctx, 'verify') || (await refuseChangedEngine(ctx, 'verify'))) return;
    try {
      const record = await verifyOne(ctx, pr);
      if (record.decision !== 'pass') ctx.setExitCode(1);
      if (record.status?.error) ctx.err(`verify: the verdict is recorded but the ${record.status.context} status was not set: ${record.status.error}`);
      ctx.out(
        values.json
          ? JSON.stringify(record)
          : `PR #${record.pr} at ${record.head.slice(0, 7)}: ${record.decision}${record.status && !record.status.error ? ` (${record.status.context}: ${record.status.state})` : ''}\n${record.entries.map(e => {
              const taken = record.fromChecks?.find(f => f.criterion === e.criterion);
              return `  ${e.criterion}: ${e.verdict}${taken ? ` (taken from the checks ${taken.checks.join(', ')})` : ''}${e.demoted ? ` (${e.demoted})` : ''}`;
            }).join('\n')}${record.summarised ? `\n  summarised, not read: ${record.summarised.join(', ')}` : ''}`
      );
    } catch (e) {
      ctx.err(`verify: ${(e as Error).message}`);
      ctx.setExitCode(1);
    }
  },
};
