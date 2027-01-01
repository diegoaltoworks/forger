/**
 * Keeps the status text on the tracker up to date: a text that did not change
 * is not written, and two writes are at least a minute apart. A change inside
 * that minute is written when it ends, from the facts of that time. A failed
 * read or write is warned about and never thrown.
 */

export const STATUS_INTERVAL_MS = 60_000;

export interface StatusPorts {
  /** The text for the facts as they are now, without a time stamp. */
  render: () => string;
  write: (body: string) => void;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  warn: (message: string) => void;
  /** Runs a handler once after `ms` and returns what cancels it; a timer that does not keep the process alive when absent. */
  later?: (handler: () => void, ms: number) => () => void;
}

const laterUnref = (handler: () => void, ms: number): (() => void) => {
  const timer = setTimeout(handler, ms);
  timer.unref();
  return () => clearTimeout(timer);
};

export class StatusPublisher {
  private written: string | null = null;
  private nextAt = 0;
  private cancelPending: (() => void) | null = null;

  constructor(private ports: StatusPorts) {}

  publish(): void {
    const wait = this.nextAt - this.ports.now();
    if (wait > 0) this.writeLater(wait);
    else this.writeNow();
  }

  /**
   * Writes what still waits, once its minute ends, so that the last text a run
   * leaves is true. Nothing is written when `superseded` says that another
   * engine has the loop by then.
   */
  async finish(superseded: () => boolean = () => false): Promise<void> {
    if (this.cancelPending === null) return;
    this.cancel();
    if (this.changed() === null) return;
    await this.ports.sleep(Math.max(0, this.nextAt - this.ports.now()));
    if (!superseded()) this.writeNow();
    this.cancel();
  }

  private writeNow(): void {
    this.cancel();
    const text = this.changed();
    if (text === null) return;
    const now = this.ports.now();
    this.nextAt = now + STATUS_INTERVAL_MS;
    try {
      this.ports.write(`${text}\nUpdated ${new Date(now).toISOString()}\n`);
      this.written = text;
    } catch (e) {
      this.failed(e);
      this.writeLater(STATUS_INTERVAL_MS);
    }
  }

  /** The text to write; null when it is on the tracker already or cannot be told. */
  private changed(): string | null {
    try {
      const text = this.ports.render();
      return text === this.written ? null : text;
    } catch (e) {
      this.failed(e);
      return null;
    }
  }

  private writeLater(ms: number): void {
    this.cancelPending ??= (this.ports.later ?? laterUnref)(() => this.writeNow(), ms);
  }

  private cancel(): void {
    this.cancelPending?.();
    this.cancelPending = null;
  }

  private failed(e: unknown): void {
    this.ports.warn(`The loop's issue does not show the status: ${e instanceof Error ? e.message : String(e)}`);
  }
}
