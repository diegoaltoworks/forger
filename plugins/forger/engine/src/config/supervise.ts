/** How the long-running supervisor paces itself on a loop, and when it stops starting that loop's engine. */
export interface SuperviseSettings {
  interval_seconds: number;
  max_restarts: number;
}

export const DEFAULT_SUPERVISE: SuperviseSettings = {interval_seconds: 300, max_restarts: 3};

export function validateSupervise(s: SuperviseSettings): void {
  if (!Number.isInteger(s.interval_seconds) || s.interval_seconds < 1) throw new Error(`supervise.interval_seconds must be a positive integer, got ${JSON.stringify(s.interval_seconds)}`);
  if (!Number.isInteger(s.max_restarts) || s.max_restarts < 0) throw new Error(`supervise.max_restarts must be a whole number of 0 or more, got ${JSON.stringify(s.max_restarts)}`);
}
