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
