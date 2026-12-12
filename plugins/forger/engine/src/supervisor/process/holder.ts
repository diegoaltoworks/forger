/** Which supervisor holds a loop, read from its lease. Pure. */

import type {LeaseView} from '../../loop';

export interface SupervisorHolder {
  pid: number | null;
  host: string;
}

/** Null when none is alive: no lease, one that ran out, or one a dead process on this machine left. */
export function supervisorHolder(view: LeaseView): SupervisorHolder | null {
  if (view.state !== 'own' && view.state !== 'live_elsewhere') return null;
  // The holder is `host:pid:id`.
  const pid = Number(view.holder.split(':').at(-2));
  return {pid: Number.isInteger(pid) && pid > 0 ? pid : null, host: view.host};
}

/** What a manager does about the supervisor on arrival, beside the plan the supervisor's own tick reads. */
export function managerStep(s: SupervisorHolder | null): 'start_supervisor' | null {
  return s === null ? 'start_supervisor' : null;
}

export function supervisorLine(s: SupervisorHolder): string {
  return `supervisor: holds this loop, pid ${s.pid ?? 'unknown'} on ${s.host}; it starts the engine itself`;
}

/** The engine a running supervisor loaded, as it recorded it at start. */
export interface SupervisorEngine {
  pid: number;
  version: string;
}

/** Says so when the supervisor holding a loop runs another engine than the checkout's. Changes nothing. */
export function supervisorEngineAnomaly(holder: SupervisorHolder | null, recorded: SupervisorEngine | null, checkout: string | null): string | null {
  if (holder === null || holder.pid === null || recorded === null || checkout === null) return null;
  if (recorded.pid !== holder.pid || recorded.version === checkout) return null;
  return `the supervisor (pid ${holder.pid}) runs engine ${recorded.version}, the checkout is at ${checkout}: restart the supervisor (stop it, then \`supervise --detach\`) to run the checkout's engine`;
}
