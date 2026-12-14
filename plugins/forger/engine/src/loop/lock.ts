/**
 * The single-runner lock: a file holding the runner's own pid. A second runner
 * on the same repo re-runs tickets the first is working, so a start refuses
 * while the holder is alive and takes over a lock whose pid is dead. The
 * decision is pure; the file and the liveness probe sit behind small seams.
 */

import {existsSync, readFileSync, unlinkSync, writeFileSync} from 'fs';

export type LockDecision =
  | {action: 'acquire'}
  | {action: 'takeover'; stalePid: number | null}
  | {action: 'refuse'; holder: number};

export function parsePid(content: string | null): number | null {
  if (content === null) return null;
  const n = Number(content.trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** An unreadable or garbage lock holds nothing, so it is taken over. */
export function decideLock(
  content: string | null,
  ownPid: number,
  isAlive: (pid: number) => boolean
): LockDecision {
  if (content === null) return {action: 'acquire'};
  const pid = parsePid(content);
  if (pid === null) return {action: 'takeover', stalePid: null};
  if (pid === ownPid) return {action: 'acquire'};
  return isAlive(pid) ? {action: 'refuse', holder: pid} : {action: 'takeover', stalePid: pid};
}

/** Signal 0 probes without delivering; EPERM means the process exists. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Polls until the pid is gone; false when the timeout passes first. */
export async function waitForExit(
  pid: number,
  timeoutMs: number,
  io: {isAlive?: (pid: number) => boolean; sleep: (ms: number) => Promise<void>; now: () => number; pollMs?: number}
): Promise<boolean> {
  const isAlive = io.isAlive ?? pidAlive;
  const end = io.now() + timeoutMs;
  while (isAlive(pid)) {
    if (io.now() >= end) return false;
    await io.sleep(io.pollMs ?? 500);
  }
  return true;
}

export type LockResult =
  | {ok: true; tookOver: number | null | undefined}
  | {ok: false; holder: number};

export class RunnerLock {
  constructor(
    private file: string,
    private ownPid: number = process.pid,
    private isAlive: (pid: number) => boolean = pidAlive,
    private pluginRoot?: string
  ) {}

  private get engineFile(): string {
    return `${this.file}.engine`;
  }

  /** The folder the live holder's engine runs from, when it recorded one; a record left by another pid is ignored. */
  holderFolder(): string | null {
    const pid = this.liveHolder();
    if (pid === null || !existsSync(this.engineFile)) return null;
    try {
      const v = JSON.parse(readFileSync(this.engineFile, 'utf-8')) as {pid?: unknown; folder?: unknown};
      return v.pid === pid && typeof v.folder === 'string' ? v.folder : null;
    } catch {
      return null;
    }
  }

  /** The pid in the lock file, or null when there is none. */
  holder(): number | null {
    return parsePid(this.read());
  }

  /** The holder's pid when it is alive. */
  liveHolder(): number | null {
    const pid = this.holder();
    return pid !== null && this.isAlive(pid) ? pid : null;
  }

  acquire(): LockResult {
    const decision = decideLock(this.read(), this.ownPid, this.isAlive);
    if (decision.action === 'refuse') return {ok: false, holder: decision.holder};
    if (decision.action === 'takeover') this.remove();
    try {
      // 'wx' fails if another runner created the file after our read.
      writeFileSync(this.file, String(this.ownPid), {flag: 'wx'});
    } catch {
      const holder = this.holder();
      if (holder !== null && holder !== this.ownPid) return {ok: false, holder};
      writeFileSync(this.file, String(this.ownPid));
    }
    if (this.pluginRoot !== undefined) writeFileSync(this.engineFile, JSON.stringify({pid: this.ownPid, folder: this.pluginRoot}) + '\n');
    return {ok: true, tookOver: decision.action === 'takeover' ? decision.stalePid : undefined};
  }

  /** Clears a lock whose pid is dead (or unreadable); a live holder's lock is left alone. Returns the pid it cleared, or null. */
  clearStale(): number | null | undefined {
    const content = this.read();
    if (content === null) return undefined;
    const pid = parsePid(content);
    if (pid !== null && this.isAlive(pid)) return undefined;
    this.remove();
    return pid;
  }

  /** Removes the lock only if this runner still holds it. */
  release(): void {
    if (this.holder() === this.ownPid) this.remove();
  }


  private read(): string | null {
    return existsSync(this.file) ? readFileSync(this.file, 'utf-8') : null;
  }

  private remove(): void {
    if (existsSync(this.file)) unlinkSync(this.file);
    if (existsSync(this.engineFile)) unlinkSync(this.engineFile);
  }
}
