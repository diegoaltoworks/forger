/**
 * Returns the tickets set aside only because CI never started once GitHub
 * starts jobs again. Nothing else reruns a refused job, so a rerun of the
 * first held pull request is how the engine finds out.
 */

import type {CommandRunner} from '../../ports';
import type {SetAsideEntry} from '../aside';
import {neverStarted} from './refused';
import {failingJobs} from '../pr-checks';

/** A refused job fails within seconds of its rerun; one still running after this was started. */
const CI_PROBE_WAIT_MS = 30_000;

export interface CiReleasePorts {
  run: CommandRunner;
  sleep(ms: number): Promise<void>;
  /** Puts the ticket back in the queue; false when that failed and it is still held. */
  requeue(ticket: string): boolean;
  warn(message: string): void;
}

type Probe = {ci: 'ran' | 'gone' | 'unknown'} | {ci: 'refused'; runs: string[]};

function probe(run: CommandRunner, pr: number): Probe {
  try {
    const view = JSON.parse(run(`gh pr view ${pr} --json state,statusCheckRollup`)) as {state?: string; statusCheckRollup?: unknown};
    if (view.state !== 'OPEN') return {ci: 'gone'};
    if (!neverStarted(run, view.statusCheckRollup)) return {ci: 'ran'};
    const runs = failingJobs(view.statusCheckRollup).flatMap(c => (c.run === null ? [] : [c.run]));
    return {ci: 'refused', runs: [...new Set(runs)]};
  } catch {
    return {ci: 'unknown'};
  }
}

/** A run that cannot be rerun stays refused, so its ticket stays held. */
function rerun(ports: CiReleasePorts, runs: string[]): boolean {
  let all = true;
  for (const id of runs) {
    try {
      ports.run(`gh run rerun ${id} --failed`);
    } catch (e) {
      all = false;
      ports.warn(`Could not rerun the Actions run ${id}: ${(e as Error).message}`);
    }
  }
  return all;
}

/** The entries with each released ticket marked answered; null when nothing changed. */
export async function releaseCiHeld(entries: SetAsideEntry[], ports: CiReleasePorts): Promise<{entries: SetAsideEntry[]; released: string[]} | null> {
  const released: string[] = [];
  const settled = new Map<string, SetAsideEntry>();
  let ciRuns = false;
  for (const e of entries) {
    if (e.ciPr === undefined) continue;
    const {ciPr, ...rest} = e;
    let seen = probe(ports.run, ciPr);
    if (seen.ci === 'refused') {
      // A run too old to rerun must not keep the next held ticket from being probed.
      if (!rerun(ports, seen.runs)) continue;
      if (!ciRuns) {
        await ports.sleep(CI_PROBE_WAIT_MS);
        seen = probe(ports.run, ciPr);
        if (seen.ci === 'refused') break;
      }
    }
    if (seen.ci === 'gone') settled.set(e.ticket, rest);
    if (seen.ci === 'gone' || seen.ci === 'unknown') continue;
    ciRuns = true;
    if (!ports.requeue(e.ticket)) continue;
    settled.set(e.ticket, {...rest, answered: true});
    released.push(e.ticket);
  }
  return settled.size === 0 ? null : {entries: entries.map(e => settled.get(e.ticket) ?? e), released};
}
