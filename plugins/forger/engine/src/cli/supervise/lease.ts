import {hostname} from 'os';
import {join} from 'path';

import {gitStateStore, localStateStore} from '../../adapters';
import {pidAlive, viewLease} from '../../loop';
import type {StateStore} from '../../ports';
import {supervisorHolder, type SupervisorHolder} from '../../supervisor';
import type {CommandContext} from '../command';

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
