/** How the long-running supervisor paces itself on a loop, and when it stops starting that loop's engine. */
export interface SuperviseSettings {
  interval_seconds: number;
  max_restarts: number;
  /** The least time between two digests of the items that are not urgent. */
  digest_minutes: number;
  /** Run by the shell to reach the owner, with the text on its standard input. */
  notify_command?: string;
}

export const DEFAULT_SUPERVISE: SuperviseSettings = {interval_seconds: 300, max_restarts: 3, digest_minutes: 60};

export function validateSupervise(s: SuperviseSettings): void {
  if (!Number.isInteger(s.interval_seconds) || s.interval_seconds < 1) throw new Error(`supervise.interval_seconds must be a positive integer, got ${JSON.stringify(s.interval_seconds)}`);
  if (!Number.isInteger(s.max_restarts) || s.max_restarts < 0) throw new Error(`supervise.max_restarts must be a whole number of 0 or more, got ${JSON.stringify(s.max_restarts)}`);
  if (!Number.isInteger(s.digest_minutes) || s.digest_minutes < 1) throw new Error(`supervise.digest_minutes must be a positive integer, got ${JSON.stringify(s.digest_minutes)}`);
  if (s.notify_command !== undefined && (typeof s.notify_command !== 'string' || s.notify_command.trim() === '')) throw new Error('supervise.notify_command must be a non-empty string when it is set');
}
