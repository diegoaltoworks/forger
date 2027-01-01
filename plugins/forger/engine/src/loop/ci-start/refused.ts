/**
 * Whether GitHub refused to start a pull request's Actions jobs, so that its
 * red checks say nothing about the change. Reads go through the injected runner.
 */

import type {CommandRunner} from '../../ports';
import {failingJobs} from '../pr-checks';

const NOT_STARTED = /\bjob was not started\b/i;

const CI_DID_NOT_RUN = 'CI did not run';

export function ciNotStartedReason(pr: number): string {
  return `${CI_DID_NOT_RUN}: GitHub did not start the jobs of PR #${pr}. The owner must act on the repository's Actions settings.`;
}

/** The opening of a halt on set-asides of which at least one is for CI that never started. */
export function ciHaltOpening(count: number): string {
  return `Set aside ${count} tickets in a row, and ${CI_DID_NOT_RUN}: GitHub did not start the jobs. The owner must act on the repository's Actions settings, then run \`resume --cause <issue>\`.`;
}

/** Only the first line: the lines under it quote each ticket's own reason. */
export function namesCiNotStarted(halt: string): boolean {
  return (halt.split('\n')[0] ?? '').includes(CI_DID_NOT_RUN);
}

/** A job that ran no step and that GitHub annotated as never started. */
function jobNotStarted(run: CommandRunner, job: string): boolean {
  const {steps} = JSON.parse(run(`gh api repos/{owner}/{repo}/actions/jobs/${job}`)) as {steps?: unknown[]};
  if ((steps?.length ?? 0) > 0) return false;
  const annotations = JSON.parse(run(`gh api repos/{owner}/{repo}/check-runs/${job}/annotations`)) as {message?: string}[];
  return annotations.some(a => NOT_STARTED.test(a.message ?? ''));
}

/** True when the rollup has failed checks and GitHub started none of them. Throws when a job cannot be read. */
export function neverStarted(run: CommandRunner, rollup: unknown): boolean {
  const failed = failingJobs(rollup);
  return failed.length > 0 && failed.every(c => c.job !== null && jobNotStarted(run, c.job));
}

/** `neverStarted` for a pull request by number; false when gh cannot show it. */
export function prNeverStarted(run: CommandRunner, pr: number): boolean {
  try {
    const {statusCheckRollup} = JSON.parse(run(`gh pr view ${pr} --json statusCheckRollup`)) as {statusCheckRollup?: unknown};
    return neverStarted(run, statusCheckRollup);
  } catch {
    return false;
  }
}
