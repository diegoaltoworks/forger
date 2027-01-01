/**
 * The iterations of a run that builds one named ticket. The runner hands in what
 * they touch; this only decides whether another one starts.
 */

import type {AutomationStatus} from '../state';

/** Why no iteration at all was started. */
export type NotStarted = 'halted' | 'not-workable' | 'no-time' | 'daily-limit';

export interface TicketPorts {
  /** Renews the lease; false when it is gone. */
  held(): Promise<boolean>;
  halted(): boolean;
  workable(): boolean;
  fits(): boolean;
  /** The minutes a worker started now may run; below 1 there is no time for one. */
  minutes(): number;
  run(round: number, minutes: number): Promise<void>;
  status(): AutomationStatus;
}

/** A pull request refused or still being checked is the same run's to finish. */
const UNFINISHED: AutomationStatus[] = ['fix-round', 'waiting-verify'];

/** Runs iterations until the ticket is settled; the reason when none was started. */
export async function driveTicket(ports: TicketPorts, maxRuns: number): Promise<NotStarted | null> {
  for (let round = 0; round < maxRuns; round++) {
    const held = await ports.held();
    const minutes = ports.minutes();
    const blocked: NotStarted | null = !held || ports.halted() ? 'halted' : !ports.workable() ? 'not-workable' : minutes < 1 ? 'no-time' : !ports.fits() ? 'daily-limit' : null;
    if (blocked !== null) return round === 0 ? blocked : null;
    await ports.run(round, minutes);
    if (!UNFINISHED.includes(ports.status())) break;
  }
  return null;
}
