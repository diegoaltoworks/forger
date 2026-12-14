/**
 * Where the loop's time goes over the runs of a report's period: run length, phases, deadline
 * endings and the commands one run repeated. Numbers only, no advice. Pure.
 */

import {PHASES, shellWords, type CommandRun, type Phases} from '../../loop';
import type {IterationRecord} from '../measure';
import type {Period} from '../waiting';

interface RepeatedCheck {
  iteration: number;
  ticket: string | null;
  command: string;
  dir: string;
  times: number;
  /** The seconds of every run of the command after its first. */
  extra_seconds: number;
}

export interface CycleTime {
  runs: number;
  run_seconds: {median: number | null; upper_quartile: number | null};
  /** The median over the runs that reached the phase; a phase no run reached is absent. */
  phase_median_seconds: Phases;
  at_deadline_share: number | null;
  repeated_checks: RepeatedCheck[];
}

export interface CycleInputs {
  iterations: IterationRecord[];
  /** The command log of each run, by iteration. */
  commands: Record<number, CommandRun[]>;
  period: Period;
  repeatedMinSeconds: number;
}

/** Linear interpolation between the two nearest values; null for no values. */
function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = sorted[Math.floor(at)] ?? 0;
  return Math.round(low + ((sorted[Math.ceil(at)] ?? low) - low) * (at - Math.floor(at)));
}

function repeatedIn(run: IterationRecord, commands: CommandRun[], minSeconds: number): RepeatedCheck[] {
  const seen = new Map<string, RepeatedCheck>();
  for (const c of commands) {
    if (c.seconds === undefined || c.seconds <= minSeconds) continue;
    const dir = c.dir ?? '.';
    const key = JSON.stringify([dir, shellWords(c.command)]);
    const first = seen.get(key);
    if (first) {
      first.times += 1;
      first.extra_seconds += c.seconds;
    } else seen.set(key, {iteration: run.iteration, ticket: run.ticket, command: c.command, dir, times: 1, extra_seconds: 0});
  }
  return [...seen.values()].filter(r => r.times > 1).map(r => ({...r, extra_seconds: Math.round(r.extra_seconds)}));
}

export function computeCycleTime(inputs: CycleInputs): CycleTime {
  const since = inputs.period.since === null ? null : Date.parse(inputs.period.since);
  const runs = inputs.iterations.filter(r => since === null || Date.parse(r.startedAt ?? '') >= since);
  const phases: Phases = {};
  for (const name of PHASES) {
    const median = quantile(runs.flatMap(r => r.phases?.[name] ?? []), 0.5);
    if (median !== null) phases[name] = median;
  }
  const seconds = runs.map(r => r.elapsedSeconds);
  const late = runs.filter(r => r.atDeadline || r.cause === 'timeout').length;
  return {
    runs: runs.length,
    run_seconds: {median: quantile(seconds, 0.5), upper_quartile: quantile(seconds, 0.75)},
    phase_median_seconds: phases,
    at_deadline_share: runs.length === 0 ? null : late / runs.length,
    repeated_checks: runs
      .flatMap(r => repeatedIn(r, inputs.commands[r.iteration] ?? [], inputs.repeatedMinSeconds))
      .sort((a, b) => b.extra_seconds - a.extra_seconds || a.iteration - b.iteration),
  };
}

export function formatCycleTime(c: CycleTime): string[] {
  if (c.runs === 0) return ['- no run in the period'];
  const phases = PHASES.flatMap(name => (c.phase_median_seconds[name] === undefined ? [] : [`${name} ${c.phase_median_seconds[name]}s`]));
  return [
    `- run length: median ${c.run_seconds.median}s, upper quartile ${c.run_seconds.upper_quartile}s, over ${c.runs} run(s)`,
    `- median by phase: ${phases.length > 0 ? phases.join(', ') : 'unknown'}`,
    `- ended at the deadline: ${Math.round((c.at_deadline_share ?? 0) * 100)}%`,
    ...(c.repeated_checks.length === 0
      ? ['- repeated checks: none']
      : c.repeated_checks.map(r => `- repeated check: \`${r.command}\` in ${r.dir} ran ${r.times} times in run ${r.iteration} (${r.ticket ?? 'no ticket'}), ${r.extra_seconds}s beyond the first`)),
  ];
}
