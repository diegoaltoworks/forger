/**
 * The restart guard: an engine that is started again and again with nothing
 * merging is not working, so past the limit the owner is asked instead. The
 * count is read from the loop's events, so it outlives the supervisor. Pure.
 */

import type {TerminalEvent} from '../../loop';
import type {Step} from './tick';

export function startsSinceMerge(events: TerminalEvent[]): number {
  const merged = events.findLastIndex(e => e.event === 'merged' || e.event === 'owner_merged');
  return events.slice(merged + 1).filter(e => e.event === 'engine_started').length;
}

export function limitRestarts(steps: Step[], starts: number, max: number): Step[] {
  if (starts < max) return steps;
  return steps.map(s =>
    s.step === 'start' || s.step === 'restart'
      ? {step: 'queue', item: {kind: 'restart_limit', ticket: null, text: `the engine is not started again: the supervisor's limit of ${max} starts with no merge between them is reached (supervise.max_restarts); find why nothing merges, then start the engine by hand`}}
      : s
  );
}
