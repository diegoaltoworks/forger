/**
 * The restart guard: an engine that is started again and again with nothing
 * built is not working, so past the limit the owner is asked instead. The
 * count is read from the loop's events, so it outlives the supervisor. Pure.
 */

import {TERMINAL_EVENTS, type TerminalEvent} from '../../loop';
import type {Step} from './tick';

/** A merge, the owner's merge, or a pull request left open for the owner: each is a run that built something. */
const PROGRESS: readonly string[] = ['merged', 'owner_merged', 'owner_review'];

/** The starts since the last progress, oldest first. */
export function startsSinceProgress(events: TerminalEvent[]): TerminalEvent[] {
  const last = events.findLastIndex(e => PROGRESS.includes(e.event));
  return events.slice(last + 1).filter(e => e.event === 'engine_started');
}

/** How the run a start began ended: the first terminal event after it, else that none was recorded. */
function endOf(start: TerminalEvent, events: TerminalEvent[]): string {
  const i = events.indexOf(start);
  for (const e of events.slice(i + 1)) {
    if (e.event === 'engine_started') break;
    if ((TERMINAL_EVENTS as readonly string[]).includes(e.event)) return e.event;
  }
  return 'no end recorded';
}

export function restartLimitText(events: TerminalEvent[], max: number): string {
  const starts = startsSinceProgress(events);
  const lines = starts.map(s => `${s.at} (${s.reason ?? 'start'}): ${endOf(s, events)}`);
  return `the engine is not started again: the supervisor's limit of ${max} starts with no merge and no hand-off to the owner between them is reached (supervise.max_restarts); starts counted: ${lines.join('; ')}. Find why nothing was built, then start the engine by hand`;
}

export function limitRestarts(steps: Step[], events: TerminalEvent[], max: number): Step[] {
  if (startsSinceProgress(events).length < max) return steps;
  return steps.map(s =>
    s.step === 'start' || s.step === 'restart'
      ? {step: 'queue', item: {kind: 'restart_limit', ticket: null, text: restartLimitText(events, max)}}
      : s
  );
}
