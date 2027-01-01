import {join, resolve} from 'path';

import {jiraSettingsOf} from '../../config';
import {hourlyVerifySweep, Logger, loopRootOf, processAlive, processTitle, eventLine, mergedPrOf, parseAllEvents, setAsideReasons, standingHalt, terminalEvent, waitingOnOwner} from '../../loop';
import {failedStepItem, formatTick, limitRestarts, planTick, repoNames, setAsideItems, tickSucceeded, unfiledDraftItems, waitingItems, type EngineStepName, type TickFacts, type LoopTick, type QueuedItem, type ReviewPr} from '../../supervisor';
import {jiraTicketLabel} from '../../tracker';
import type {Command, CommandContext} from '../command';
import {reposOf} from '../multi';
import {readGreenPrs, readOrient} from '../supervisor';
import {superviseRepos} from './long';
import {installUnit, uninstallUnit} from './install';
import {printUnit} from './unit';
import {detachSupervisor} from './detach';
import {tell} from './tell';

const STEP_ARGS: Record<EngineStepName, string[]> = {
  start: ['run', '--continuous', '--detach'],
  restart: ['run', '--continuous', '--detach'],
  recover: ['recover'],
};

function spawnEngine(pluginRoot: string) {
  return (repo: string, args: string[]) => {
    const out = Bun.spawnSync(['bun', resolve(pluginRoot, 'bin/work.ts'), ...args], {cwd: repo, stdout: 'pipe', stderr: 'pipe'});
    return {exitCode: out.exitCode, stdout: out.stdout.toString(), stderr: out.stderr.toString()};
  };
}

/** Whether `recover` already filed its revert ticket; an unanswered tracker counts as filed, so none is filed twice. */
function revertFiled(ctx: CommandContext, pr: number | null): boolean {
  if (pr === null) return false;
  try {
    return ctx.tracker().tickets({state: 'all', title: `Revert or fix PR #${pr}:`}).length > 0;
  } catch {
    return true;
  }
}

/** Jira's tickets are shown by their keys. */
function labelled(ctx: CommandContext, items: QueuedItem[]): QueuedItem[] {
  const jira = jiraSettingsOf(ctx.config);
  return jira ? items.map(i => ({...i, ticket: i.ticket === null ? null : jiraTicketLabel(jira, i.ticket)})) : items;
}

/** The items parked for the owner. */
function readWaiting(ctx: CommandContext, reasons: ReadonlyMap<number, string>): QueuedItem[] {
  const tracker = ctx.tracker();
  if (tracker.queue !== 'tracker') return setAsideItems(waitingOnOwner(ctx.runner.setAsides(), t => ctx.backlog.isCompleted(t)));
  const issues = ['needs-info', 'needs-human'].flatMap(label => tracker.tickets({state: 'open', label, limit: 100}));
  const unique = [...new Map(issues.map(i => [i.number, i])).values()];
  const prs = JSON.parse(ctx.run()('gh pr list --state open --label owner-review --limit 100 --json number,title,url,headRefName')) as ReviewPr[];
  return labelled(ctx, waitingItems(unique, prs, reasons));
}

function readFacts(ctx: CommandContext): {facts: TickFacts; error: string | null} {
  const {status, plan, events} = readOrient(ctx);
  const tracker = ctx.tracker();
  let waiting: QueuedItem[] = [];
  let error: string | null = null;
  try {
    waiting = readWaiting(ctx, setAsideReasons(events));
  } catch (err) {
    error = `the items waiting on the owner: ${(err as Error).message}`;
  }
  waiting = [...labelled(ctx, unfiledDraftItems(events)), ...waiting];
  let halt: TickFacts['halt'] = null;
  if (plan.action === 'surface_halt') {
    const event = standingHalt(events);
    halt = {event, reason: plan.reason, revertFiled: event?.event === 'unverified' && revertFiled(ctx, mergedPrOf(event.reason))};
  }
  const green = tracker.queue === 'tracker' ? readGreenPrs(ctx) : [];
  if (green === null) error ??= 'the open pull requests: gh could not list them';
  const inFlight = status.in_flight.flatMap(r => (r.alive && r.ticket !== null ? [r.ticket] : []));
  return {facts: {plan, engineDied: status.runner.pid !== null && !status.runner.alive, halt, waiting, green: green ?? [], inFlight}, error};
}

/** Best effort, logged to stderr so `--json` output stays one document. */
function sweepVerifyCheckouts(ctx: CommandContext, repo: string): void {
  try {
    const run = ctx.run();
    const root = loopRootOf(run, ctx.projectRoot);
    const {removed} = hourlyVerifySweep(run, join(root, ctx.config.paths.tmp), {isAlive: processAlive, now: ctx.deps.now ?? Date.now});
    if (removed.length === 0) return;
    const logger = new Logger(join(root, ctx.config.paths.log), line => console.error(line));
    for (const line of removed) logger.log('INFO', `supervise [${repo}] removed ${line.what}`);
  } catch (err) {
    console.error(`supervise [${repo}] the dead verify checkouts were not swept: ${(err as Error).message}`);
  }
}

/** `guarded` counts each engine start in the loop's events and stops starting past `supervise.max_restarts`. */
function tick(ctx: CommandContext, repo: string, guarded = false): LoopTick {
  const out: LoopTick = {repo, done: [], queued: [], error: null};
  try {
    const {facts, error} = readFacts(ctx);
    out.error = error;
    const engine = ctx.deps.engine ?? spawnEngine(ctx.pluginRoot);
    const planned = planTick(facts);
    const steps = guarded ? limitRestarts(planned, parseAllEvents(ctx.stateStore.readEvents()), ctx.config.supervise.max_restarts) : planned;
    const refused = new Set<number>();
    for (const s of steps) {
      if (s.step === 'queue') {
        out.queued.push(s.item);
        continue;
      }
      if (s.step === 'verify' || s.step === 'merge') {
        if (refused.has(s.pr)) continue;
        const r = engine(ctx.projectRoot, [s.step, '--pr', String(s.pr), '--json']);
        const ok = r.exitCode === 0;
        const detail = (ok ? r.stdout : r.stderr || r.stdout).trim() || `exit ${r.exitCode}`;
        out.done.push({step: s.step, pr: s.pr, ok, detail});
        if (!ok) {
          refused.add(s.pr);
          out.queued.push({kind: 'green_pr', ticket: null, text: `PR #${s.pr} is green and ${s.step} refused it: ${detail}`});
        }
        continue;
      }
      // Recorded before the start: a start that cannot be counted is not made.
      if (guarded && s.step !== 'recover') {
        const at = new Date();
        ctx.stateStore.appendEvent(eventLine(terminalEvent('engine_started', 0, null, `the supervisor ran ${s.step}`, at)), at);
      }
      const r = engine(ctx.projectRoot, STEP_ARGS[s.step]);
      const ok = r.exitCode === 0;
      const detail = (ok ? r.stdout : r.stderr || r.stdout).trim() || `exit ${r.exitCode}`;
      out.done.push({step: s.step, ok, detail});
      if (!ok) out.queued.push(failedStepItem(s.step, detail, facts));
    }
  } catch (err) {
    out.error = (err as Error).message;
  }
  sweepVerifyCheckouts(ctx, repo);
  tell(ctx, repo, out.queued);
  return out;
}

export const supervise: Command = {
  name: 'supervise',
  needs: 'none',
  flags: ['once', 'repos', 'unit', 'install', 'uninstall', 'force', 'detach', 'json'],
  help: `  supervise --repos PATH,PATH [--json]
                   The supervisor as a process that runs until SIGTERM or SIGINT: the tick below for a loop when an event
                   arrives for it and every \`supervise.interval_seconds\`. One per loop, held by a lease; after
                   \`supervise.max_restarts\` engine starts with no merge between them it queues restart_limit instead
  supervise --repos PATH,PATH --detach [--json]
                   Start that process so it outlives this one (a systemd scope of its own on Linux where a user scope
                   can start, else a new session), and print which and its pid once it holds every loop. Refused while a supervisor holds any of them, naming the holder
  supervise --unit --repos PATH,PATH [--json]
                   Print what keeps the supervisor running on this host: a systemd user unit or a launchd agent that
                   restarts it when it fails, or under the docker sandbox a container command with a restart policy. Its
                   environment, the tracker token among it, comes from a file it names. Writes and installs nothing
  supervise --install --repos PATH,PATH [--force] [--json]
                   Write that definition and its environment file (owner-only; the plugin folder, tracker token, PATH
                   and GIT_SSH_COMMAND of this environment; the names are printed, never a value), then enable it.
                   Says whether lingering is on and prints the command that turns it on. Refuses to replace a
                   different definition without --force
  supervise --uninstall --repos PATH,PATH [--json]
                   Disable the service and remove the definition and the environment file
  supervise --once [--repos PATH,PATH] [--json]
                   One tick of the supervisor, with no AI: for each loop, start or restart its engine or run \`recover\`
                   as the approval table allows, and queue the rest for the owner. Each new queued item is told on the loop's status issue
                   and to \`supervise.notify_command\`: a halt or a failed start at once, the rest as a digest. Exits 1 when a step failed or a loop could not be read.
                   A tick also removes the checkouts of dead verifies, as \`gc\` does, at most once an hour`,
  run(ctx) {
    process.title = processTitle('supervise', ctx.values.repos === undefined ? [ctx.projectRoot] : reposOf(ctx));
    if (ctx.values.detach) return detachSupervisor(ctx);
    if (ctx.values.install) return installUnit(ctx);
    if (ctx.values.uninstall) return uninstallUnit(ctx);
    if (ctx.values.unit) return printUnit(ctx);
    if (!ctx.values.once) {
      if (ctx.values.repos !== undefined) return superviseRepos(ctx, (loop, repo) => tick(loop, repo, true));
      console.error('supervise: pass --once');
      console.error('supervise: or pass --repos PATH,PATH to keep supervising');
      process.exitCode = 1;
      return;
    }
    const paths = ctx.values.repos === undefined ? null : reposOf(ctx);
    const loops = paths === null
      ? [tick(ctx, repoNames([ctx.projectRoot])[0]!)]
      : repoNames(paths).map((name, i) => tick(ctx.at(paths[i]!), name));
    console.log(ctx.values.json ? JSON.stringify({loops}) : formatTick(loops));
    if (!tickSucceeded(loops)) process.exitCode = 1;
  },
};
