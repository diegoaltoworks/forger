import {existsSync, readFileSync, writeFileSync} from 'fs';
import {hostname} from 'os';
import {join} from 'path';

import {gitStateStore, localStateStore} from '../../adapters';
import {pidAlive, viewLease} from '../../loop';
import type {StateStore} from '../../ports';
import {supervisorEngineAnomaly, supervisorHolder, supervisorScopeAnomaly, type SupervisorEngine, type SupervisorHolder} from '../../supervisor';
import type {CommandContext} from '../command';
import {realService} from '../detach';

const LEASE_FILE = 'supervisor-lease.json';

/** The supervisor's own lease, kept where the loop's state lives and apart from the engine's. Reading it writes nothing. */
export function supervisorLeaseStore(ctx: CommandContext): StateStore {
  const {projectRoot: root, config} = ctx;
  const tmp = join(root, config.paths.tmp);
  if ((ctx.values.from ?? config.state.home) === 'branch') return gitStateStore({repo: root, branch: config.state.branch, tmpDir: tmp, leaseFile: LEASE_FILE});
  return localStateStore({state: join(root, config.paths.state), events: join(root, config.paths.events), lease: join(tmp, LEASE_FILE)});
}

export function readSupervisor(ctx: CommandContext): SupervisorHolder | null {
  const view = viewLease(supervisorLeaseStore(ctx).readLease(), new Date(ctx.deps.now?.() ?? Date.now()), {host: hostname(), isAlive: pidAlive});
  return supervisorHolder(view);
}

const ENGINE_FILE = 'supervisor-engine.json';

/** The checkout's engine version: the commit its plugin copy is at, null when that cannot be read. */
function checkoutEngine(ctx: CommandContext): string | null {
  const r = ctx.capture()(`git -C '${ctx.pluginRoot.replace(/'/g, `'\\''`)}' rev-parse --short HEAD`);
  return r.exitCode === 0 && r.stdout.trim() !== '' ? r.stdout.trim() : null;
}

/** Written by the supervisor as it starts: which engine this process loaded. */
export function recordSupervisorEngine(ctx: CommandContext, pid: number): void {
  const version = checkoutEngine(ctx);
  if (version === null) return;
  writeFileSync(join(ctx.projectRoot, ctx.config.paths.tmp, ENGINE_FILE), JSON.stringify({pid, version}) + '\n');
}

export function readSupervisorEngine(ctx: CommandContext): SupervisorEngine | null {
  const file = join(ctx.projectRoot, ctx.config.paths.tmp, ENGINE_FILE);
  if (!existsSync(file)) return null;
  try {
    const v = JSON.parse(readFileSync(file, 'utf-8')) as Partial<SupervisorEngine>;
    return typeof v.pid === 'number' && typeof v.version === 'string' ? {pid: v.pid, version: v.version} : null;
  } catch {
    return null;
  }
}

/** The warnings `orient` and `status` print about the supervisor that holds this loop. */
export function supervisorAnomalies(ctx: CommandContext, holder: SupervisorHolder | null): string[] {
  return [supervisorEngineAnomaly(holder, readSupervisorEngine(ctx), checkoutEngine(ctx)), sharedScope(ctx, holder)].filter(a => a !== null);
}

/** A pid means nothing on another host, so only a supervisor on this one is looked up. */
function sharedScope(ctx: CommandContext, holder: SupervisorHolder | null): string | null {
  if (holder === null || holder.pid === null || holder.host !== hostname()) return null;
  const service = ctx.deps.service ?? realService;
  const cgroup = (who: number | 'self'): string | null => {
    const r = service(['cat', `/proc/${who}/cgroup`]);
    return r.exitCode === 0 ? r.stdout : null;
  };
  return supervisorScopeAnomaly(cgroup(holder.pid), cgroup('self'));
}
