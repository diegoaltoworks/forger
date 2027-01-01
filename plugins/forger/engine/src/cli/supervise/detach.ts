import {hostname} from 'os';
import {join} from 'path';

import {pidAlive} from '../../loop';
import {repoNames} from '../../supervisor';
import type {CommandContext} from '../command';
import {startDetached} from '../detach';
import {reposOf} from '../multi';
import {readSupervisor} from './lease';

/** A lease on the state branch is a push for each loop, so the new process is given more than a moment. */
const CLAIM_WAIT_MS = 60_000;
const POLL_MS = 250;

function refuse(ctx: CommandContext, reason: string): void {
  ctx.err(`supervise --detach: ${reason}`);
  ctx.setExitCode(1);
}

/** Starts one supervisor for all the repositories, and succeeds only once that process holds every one of them. */
export async function detachSupervisor(ctx: CommandContext): Promise<void> {
  if (ctx.values.once || ctx.values.unit) return refuse(ctx, 'goes with --repos alone, not with --once or --unit');
  if (ctx.values.repos === undefined) return refuse(ctx, 'pass --repos PATH,PATH');
  const paths = reposOf(ctx);
  const names = repoNames(paths);
  for (const [i, path] of paths.entries()) {
    let held;
    try {
      held = readSupervisor(ctx.at(path));
    } catch (err) {
      return refuse(ctx, `not starting: ${names[i]} could not be read: ${(err as Error).message}`);
    }
    if (held) return refuse(ctx, `not starting: a supervisor already holds ${names[i]}, pid ${held.pid ?? 'unknown'} on ${held.host}`);
  }

  const started = startDetached(ctx, 'supervisor', [process.argv[0]!, join(ctx.pluginRoot, 'bin', 'work.ts'), 'supervise', '--repos', paths.join(',')], paths[0]!);
  const {pid, unit} = started;
  const now = ctx.deps.now ?? Date.now;
  const sleep = ctx.deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const holds = (path: string): boolean => {
    try {
      const held = readSupervisor(ctx.at(path));
      return held?.pid === pid && held.host === hostname();
    } catch {
      return false;
    }
  };
  const deadline = now() + CLAIM_WAIT_MS;
  let missing = paths.filter(p => !holds(p));
  // A pid of 0 is a spawn that failed, and signalling it would reach this process's own group.
  while (missing.length && pid > 0 && pidAlive(pid) && now() < deadline) {
    await sleep(POLL_MS);
    missing = missing.filter(p => !holds(p));
  }
  if (missing.length) {
    // Half a supervisor would leave the other loops to a second one.
    if (pid > 0 && pidAlive(pid)) process.kill(pid, 'SIGTERM');
    const logs = missing.map(p => join(p, ctx.at(p).config.paths.log)).join(', ');
    return refuse(ctx, `the process started (pid ${pid}) does not hold ${missing.map(p => names[paths.indexOf(p)]).join(', ')}; see ${logs}`);
  }
  const data = {pid, repos: names, mode: unit === null ? 'session' : 'scope', ...(unit === null ? {} : {unit})};
  ctx.out(ctx.values.json ? JSON.stringify(data) : `supervisor started ${started.how}, pid ${pid}, holding ${names.join(', ')}${started.why}`);
}
