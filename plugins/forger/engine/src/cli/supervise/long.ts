import {mkdirSync} from 'fs';
import {hostname} from 'os';
import {join} from 'path';

import {gitStateStore, localStateStore} from '../../adapters';
import {DEFAULT_LEASE_TTL_SECONDS, Logger, pidAlive} from '../../loop';
import type {StateStore} from '../../ports';
import {formatTick, repoNames, superviseLoops, type LoopTick, type SupervisedLoop} from '../../supervisor';
import type {CommandContext} from '../command';
import {followedRepo, reposOf} from '../multi';
import {scrubber} from './tell';

const LEASE_FILE = 'supervisor-lease.json';

/** The supervisor's own lease, kept where the loop's state lives and apart from the engine's. */
function leaseStore(ctx: CommandContext): StateStore {
  const {projectRoot: root, config} = ctx;
  const tmp = join(root, config.paths.tmp);
  if (config.state.home === 'branch') return gitStateStore({repo: root, branch: config.state.branch, tmpDir: tmp, leaseFile: LEASE_FILE});
  mkdirSync(tmp, {recursive: true});
  return localStateStore({state: join(root, config.paths.state), events: join(root, config.paths.events), lease: join(tmp, LEASE_FILE)});
}

function onSignals(handler: (signal: string) => void): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => handler(signal));
}

export async function superviseRepos(ctx: CommandContext, tick: (loop: CommandContext, repo: string) => LoopTick): Promise<void> {
  const paths = reposOf(ctx);
  const names = repoNames(paths);
  let signal: string | null = null;
  (ctx.deps.onStop ?? onSignals)(s => (signal = s));
  const now = ctx.deps.now ?? Date.now;
  const self = `${hostname()}:${process.pid}:${crypto.randomUUID().slice(0, 8)}`;
  const loggers = new Map<string, Logger>();
  const print = ctx.values.json ? () => {} : (line: string) => console.log(line);
  const note = (repo: string, raw: string): void => {
    const text = scrubber(ctx, paths[names.indexOf(repo)]!)(raw);
    const line = `supervise [${repo}] ${text}`;
    const logger = loggers.get(repo);
    // A repository whose config could not be read has no log to write to.
    if (!logger) console.error(line);
    else logger.log('INFO', line);
    if (ctx.values.json) console.log(JSON.stringify({repo, note: text}));
  };
  const loops = paths.flatMap((path, i): SupervisedLoop[] => {
    const name = names[i]!;
    try {
      const loop = ctx.at(path);
      const {config} = loop;
      const lease = leaseStore(loop);
      const followed = followedRepo(name, path);
      loggers.set(name, new Logger(join(path, config.paths.log), print));
      return [{
        name,
        events: followed.read,
        pollMs: followed.pollMs,
        intervalMs: config.supervise.interval_seconds * 1000,
        claim: () => lease.claimLease({self, host: hostname(), ttlSeconds: DEFAULT_LEASE_TTL_SECONDS, now: new Date(now()), isAlive: pidAlive}),
        release: () => lease.releaseLease(self),
        // A new context each time: one keeps the config and backlog it first read.
        tick: () => tick(ctx.at(path), name),
      }];
    } catch (err) {
      note(name, `left out: ${(err as Error).message}`);
      return [];
    }
  });
  const report = (result: LoopTick): void => {
    const scrub = scrubber(ctx, paths[names.indexOf(result.repo)]!);
    const [, ...lines] = scrub(formatTick([result])).split('\n');
    const logger = loggers.get(result.repo)!;
    for (const line of lines.filter(l => l !== '  did: nothing' && l !== '  queued: nothing')) {
      logger.log(result.error === null && result.done.every(d => d.ok) ? 'INFO' : 'WARN', `supervise [${result.repo}] ${line.trim()}`);
    }
    if (ctx.values.json) console.log(JSON.stringify(result, (_key, value: unknown) => (typeof value === 'string' ? scrub(value) : value)));
  };
  const stopped = await superviseLoops({
    loops,
    now,
    sleep: ctx.deps.sleep ?? (ms => new Promise(r => setTimeout(r, ms))),
    stopped: () => signal !== null,
    renewMs: (DEFAULT_LEASE_TTL_SECONDS * 1000) / 3,
    report,
    note,
  });
  if (!stopped) {
    console.error('supervise: no repository is left to supervise');
    process.exitCode = 1;
  }
}
