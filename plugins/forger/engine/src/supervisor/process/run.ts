/**
 * The long-running supervisor over several loops: it holds one lease per loop,
 * runs a loop's tick when an event lands for it and at its interval, and goes
 * on until it is told to stop. Pure over the injected loops, clock and sleep.
 */

import type {TerminalEvent} from '../../loop';
import type {LeaseClaim} from '../../ports';
import type {LoopTick} from './tick';

export interface SupervisedLoop {
  name: string;
  /** The events that wake the loop's tick. */
  events: () => TerminalEvent[];
  pollMs: number;
  intervalMs: number;
  claim: () => LeaseClaim;
  release: () => void;
  tick: () => LoopTick;
}

export interface SuperviseOptions {
  loops: SupervisedLoop[];
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  stopped: () => boolean;
  renewMs: number;
  /** What the tick did, with only the queued items and errors not already reported. */
  report: (tick: LoopTick) => void;
  note: (repo: string, message: string) => void;
  stepMs?: number;
}

interface Watched {
  loop: SupervisedLoop;
  held: boolean;
  seen: number | null;
  nextRenew: number;
  nextPoll: number;
  nextTick: number;
  queued: Set<string>;
  error: string | null;
  trouble: string | null;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function trouble(o: SuperviseOptions, w: Watched, text: string): void {
  if (w.trouble !== text) o.note(w.loop.name, text);
  w.trouble = text;
}

/** False when another supervisor holds the loop, which is then left out. */
function claim(o: SuperviseOptions, w: Watched): boolean {
  w.nextRenew = o.now() + o.renewMs;
  let answer: LeaseClaim;
  try {
    answer = w.loop.claim();
  } catch (err) {
    w.held = false;
    trouble(o, w, `the lease could not be claimed: ${message(err)}`);
    return true;
  }
  w.held = answer.ok;
  if (answer.ok) return true;
  if (answer.reason === 'lost') {
    trouble(o, w, 'the lease could not be written; no step is taken until it is');
    return true;
  }
  o.note(w.loop.name, `left out: a supervisor already holds it, ${answer.holder} until ${answer.expiresAt}`);
  return false;
}

function newEvents(o: SuperviseOptions, w: Watched): boolean {
  w.nextPoll = o.now() + w.loop.pollMs;
  try {
    const count = w.loop.events().length;
    const fresh = w.seen !== null && count > w.seen;
    w.seen = count;
    return fresh;
  } catch (err) {
    trouble(o, w, `the events could not be read: ${message(err)}`);
    return false;
  }
}

function runTick(o: SuperviseOptions, w: Watched): void {
  w.nextTick = o.now() + w.loop.intervalMs;
  const result = w.loop.tick();
  const keys = result.queued.map(q => JSON.stringify(q));
  const queued = result.queued.filter((_, i) => !w.queued.has(keys[i]!));
  const error = result.error === w.error ? null : result.error;
  w.queued = new Set(keys);
  w.error = result.error;
  if (result.done.length || queued.length || error !== null) o.report({...result, queued, error});
}

/** Resolves with false when every loop was left out, and with true when it was told to stop. */
export async function superviseLoops(o: SuperviseOptions): Promise<boolean> {
  let watched: Watched[] = o.loops.map(loop => ({loop, held: false, seen: null, nextRenew: 0, nextPoll: 0, nextTick: 0, queued: new Set(), error: null, trouble: null}));
  try {
    watched = watched.filter(w => claim(o, w));
    while (watched.length && !o.stopped()) {
      for (const w of [...watched]) {
        if (o.now() >= w.nextRenew && !claim(o, w)) {
          watched = watched.filter(x => x !== w);
          continue;
        }
        if (!w.held) continue;
        const woken = o.now() >= w.nextPoll && newEvents(o, w);
        if (woken || o.now() >= w.nextTick) runTick(o, w);
      }
      if (watched.length) await o.sleep(o.stepMs ?? 1000);
    }
    return o.stopped();
  } finally {
    // A loop whose last renewal failed may still carry this lease; releasing one held by another does nothing.
    for (const w of watched) {
      try {
        w.loop.release();
        o.note(w.loop.name, 'released the lease');
      } catch (err) {
        o.note(w.loop.name, `the lease could not be released: ${message(err)}`);
      }
    }
  }
}
