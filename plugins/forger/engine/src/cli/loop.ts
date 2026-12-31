import {findHarness, guardRefusal} from '../adapters';
import {watchRepos} from './multi';
import {harnessOfRoot} from './harness-of';
import {commandsGateProblems, commandsGateRefusal, hooksGateProblems, hooksGateRefusal, modelsGateRefusal, modelsProblems, readCatalogue} from '../checks';
import {spawnSync} from 'child_process';
import {join, relative} from 'path';
import {processTitle, currentTicket, greenPrLine, parseWatchedEvents, RunnerLock, waitForExit, fastForwardRefusal, parseHaltClear, planBaseSync, readBaseSync, RESUME_FORMS, touchesPlugin} from '../loop';
import {detectLayout} from '../config';
import {cancelledReleaseLine, cancelledReleases, supervisorLine} from '../supervisor';
import {gitignoreLines} from '../packs';
import {detachEngine, engineStartLine, readEngineStart} from './detach';
import type {AutomationState} from '../loop';
import type {Command} from './command';
import {engineFacts, engineLines} from './version/command';
import {readSupervisor, supervisorEngineLine} from './supervise/lease';
import {readGreenPrs} from './supervisor';

/** The marker keeps the child from restarting itself again: one restart only. */
function restartSelf(): number {
  const child = spawnSync(process.argv[0] ?? 'bun', process.argv.slice(1), {stdio: 'inherit', env: {...process.env, FORGER_RESTARTED: '1'}});
  return child.status ?? 1;
}

export const run: Command = {
  name: 'run',
  needs: 'loop',
  flags: ['iterations', 'continuous', 'detach'],
  help: `  run [N]          Run N iterations (default: 1); first fast-forwards a base branch that is behind its remote
  run --continuous Run until all tasks complete
  run --continuous --detach
                   Start the engine so it outlives this session: a container with a restart policy under the docker sandbox, else a systemd scope
                   of its own on Linux where a user scope can start, else a new session; it says which
                   Only one runner works a repo at a time: a second run refuses while the runner named in the lock file is alive.
                   Stops after N iterations (enforced per session), when no progress is made for maxStallIterations (stall detection), when the HALT file exists, and on maxConsecutiveFailures consecutive failures.
                   Config: .forger/workloop.config.json in the consumer repo (see docs/reference/configuration.md).`,
  async run(ctx) {
    const {values, positionals, runner, run, config, projectRoot, pluginRoot} = ctx;
    process.title = processTitle('run', [projectRoot]);
    const unguarded = guardRefusal(findHarness(config.harness), config.allow_unguarded);
    if (unguarded) {
      console.error(`Not starting: ${unguarded}.`);
      process.exitCode = 1;
      return;
    }
    const hooks = hooksGateRefusal(hooksGateProblems(projectRoot, pluginRoot, harnessOfRoot(projectRoot)));
    if (hooks) {
      console.error(`Not starting: ${hooks}.`);
      process.exitCode = 1;
      return;
    }
    const commands = commandsGateRefusal(commandsGateProblems(projectRoot, pluginRoot, run(), harnessOfRoot(projectRoot)));
    if (commands) {
      console.error(`Not starting: ${commands}.`);
      process.exitCode = 1;
      return;
    }
    const harness = harnessOfRoot(projectRoot);
    const models = modelsGateRefusal(modelsProblems(config, harness, readCatalogue(harness, run())));
    if (models) {
      console.error(`Not starting: ${models}.`);
      process.exitCode = 1;
      return;
    }
    const base = config.base_branch;
    const sync = readBaseSync(run(), base, gitignoreLines(detectLayout(projectRoot).dir));
    if (planBaseSync(sync, runner.statusReport().runner.alive) === 'fast-forward') {
      const before = ctx.capture()('git rev-parse HEAD').stdout.trim();
      const merged = ctx.capture()(`git merge --ff-only origin/${base}`);
      if (merged.exitCode !== 0) {
        console.error(`Not starting: ${fastForwardRefusal(base, merged.stderr || merged.stdout)}.`);
        process.exitCode = 1;
        return;
      }
      const changed = ctx.capture()(`git diff --name-only ${before} HEAD`).stdout;
      if (!values.detach && process.env.FORGER_RESTARTED !== '1' && touchesPlugin(changed, relative(projectRoot, pluginRoot))) {
        console.log(`${base} moved the plugin the engine runs from; starting again on the new code`);
        process.exitCode = (ctx.deps.restart ?? restartSelf)();
        return;
      }
    }
    if (values.detach) {
      detachEngine(ctx);
      return;
    }
    const iterationArg = positionals[1] || (values.iterations as string);
    const started = await runner.run(parseInt(iterationArg, 10), values.continuous as boolean);
    if (runner.endedBy !== null) {
      console.error(`The run ended without finishing: ${runner.endedBy}. See the event file.`);
      process.exitCode = 1;
    } else if (!started) {
      console.error('Another runner is already running; not starting a second one.');
      process.exitCode = 1;
    }
  },
};

export const status: Command = {
  name: 'status',
  needs: 'loop',
  flags: ['json', 'from'],
  help: '  status [--json] [--from local|branch] Show current status, runner pid and liveness, a supervisor holding the loop, and an open release PR whose checks were cancelled; --from branch reads the state branch of a clone',
  run(ctx) {
    const {values, runner, config} = ctx;
    const releases = cancelledReleases(ctx.run(), config.release, config.base_branch);
    const supervisor = readSupervisor(ctx);
    const anomaly = supervisorEngineLine(ctx, supervisor);
    const engine = engineFacts(ctx, runner.runningEngineFolder());
    const green = ctx.tracker().queue === 'tracker' ? readGreenPrs(ctx) : null;
    if (values.json) console.log(JSON.stringify({...runner.statusReport(), engine, engine_start: readEngineStart(ctx), supervisor, anomalies: anomaly ? [anomaly] : [], green_prs: green ?? [], cancelled_releases: releases}));
    else {
      runner.showStatus();
      for (const line of engineLines(engine)) console.log(line);
      console.log(engineStartLine(ctx));
      if (supervisor) console.log(supervisorLine(supervisor));
      if (anomaly) console.log(`! ${anomaly}`);
      for (const g of green ?? []) console.log(greenPrLine(g));
      for (const r of releases ?? []) console.log(`! ${cancelledReleaseLine(r)}`);
      if (releases === null) console.log('Release checks: unknown, the open pull requests could not be read');
    }
  },
};

export const reset: Command = {
  name: 'reset',
  needs: 'loop',
  flags: [],
  help: '  reset            Reset state to start fresh',
  run({runner}) {
    runner.resetState();
  },
};

export const watch: Command = {
  name: 'watch',
  needs: 'none',
  flags: ['repos', 'timeout'],
  help: `  watch [--repos PATH,PATH] [--timeout S]
                   Live status display; with --repos, follow every loop's events (terminal and mid-run) as one JSON line each, tagged with its repository`,
  async run(ctx) {
    if (ctx.values.repos === undefined) {
      await ctx.runner.watch();
      return;
    }
    await watchRepos(ctx);
  },
};

export const resume: Command = {
  name: 'resume',
  needs: 'loop',
  flags: ['cause', 'not-a-defect'],
  help: `  resume --cause <issue> | --not-a-defect "<why>"
                   Clear HALT and resume; the issue that fixes or tracks the cause, or why it was not a defect, is recorded with the failure`,
  run(ctx) {
    const {runner, values} = ctx;
    const parsed = parseHaltClear(values.cause, values['not-a-defect']);
    if (!parsed.ok) {
      console.error(`Not resuming: ${parsed.problem}. The halt stays. Give one of:\n  ${RESUME_FORMS}`);
      process.exitCode = 1;
      return;
    }
    const {cause} = parsed.why;
    if (cause !== null && ctx.tracker().queue === 'tracker' && !ctx.tracker().exists(Number(cause))) {
      console.error(`Not resuming: #${cause} is not an issue in the tracker. The halt stays. Give the issue that fixes or tracks the cause, or use --not-a-defect "<why>".`);
      process.exitCode = 1;
      return;
    }
    runner.clearHalt('halt_cleared', null, parsed.why);
    console.log('Halt cleared. You can now run automation again.');
    runner.showStatus();
  },
};

export const halt: Command = {
  name: 'halt',
  needs: 'loop',
  flags: ['wait', 'timeout'],
  help: `  halt [reason] [--wait [--timeout S]]
                   Manually halt automation; with --wait, block until the runner has stopped and say which ticket it ended on (exit 1 at the timeout)`,
  async run({positionals, runner, values, stateStore, config, projectRoot, deps}) {
    const reason = positionals[1] || 'Manual halt';
    const lock = new RunnerLock(join(projectRoot, config.paths.lock));
    const pid = lock.liveHolder();
    const stored = stateStore.readState();
    const ticket = stored === null ? null : currentTicket(JSON.parse(stored) as AutomationState);
    const seen = parseWatchedEvents(stateStore.readEvents()).length;
    runner.halt(reason);
    if (!values.wait) return;
    if (pid === null) {
      console.log('No runner is alive.');
      return;
    }
    const stopped = await waitForExit(pid, parseInt(values.timeout as string, 10) * 1000, {
      sleep: deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))),
      now: deps.now ?? Date.now,
    });
    if (!stopped) {
      console.error(`Runner pid ${pid} is still alive after ${values.timeout}s.`);
      process.exitCode = 1;
      return;
    }
    const ended = parseWatchedEvents(stateStore.readEvents())
      .slice(seen)
      .filter(e => !(e.event === 'halted' && e.reason === reason))
      .at(-1);
    const last = ended?.ticket ?? ticket;
    console.log(`Runner pid ${pid} has stopped. Last ticket: ${last ?? 'none'}${ended ? `, ended ${ended.event}${ended.reason ? `: ${ended.reason}` : ''}` : ''}.`);
  },
};
