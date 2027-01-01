/** The time limits of a run that a job on a CI host holds to. Pure. */

/** What the engine keeps of the job's time, to save the worker's work after it ends the worker. */
export const SAVE_MINUTES = 5;

/** The life of a GitHub App installation token. */
const APP_TOKEN_MINUTES = 60;

/** A host that cancels a job kills it within seconds, so the worker is ended in less. */
export const JOB_KILL_GRACE_SECONDS = 5;

/** The minutes a worker started now may run: the configured limit, cut short by the job's deadline. */
export function workerMinutes(configured: number, deadline: number | null, now: number): number {
  if (deadline === null) return configured;
  return Math.min(configured, Math.floor((deadline - now) / 60_000) - SAVE_MINUTES);
}

/** Why a run of `minutes` cannot finish on the token it starts with; null when it can. */
export function appTokenRefusal(source: 'env' | 'app', minutes: number): string | null {
  const most = APP_TOKEN_MINUTES - SAVE_MINUTES;
  if (source !== 'app' || minutes <= most) return null;
  return `a GitHub App token lasts ${APP_TOKEN_MINUTES} minutes and a worker may run ${minutes}: set limits.timeoutMinutes to ${most} or less`;
}
