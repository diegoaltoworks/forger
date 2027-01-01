/**
 * The pure half of journey timing: the recorded seconds of each journey, the
 * verdict that compares a measured time with its record, and the update that
 * only ever records a new or faster time. Pure.
 */

import type {Gap} from '../gaps';
import type {Finding} from '../waivers';
import type {Journey} from './journeys';

export const JOURNEYS_BASELINE_PATH = '.forger/journeys-baseline.json';
const TIMED_OPINION = 'journeys.timed';

export type JourneyTimes = Record<string, number>;

export interface JourneyTiming {
  name: string;
  /** Seconds the journey's command took; null when it was not run to the end. */
  seconds: number | null;
  /** The earlier measurements of this run that were over the limit; absent when it was measured once. */
  slow?: number[];
}

export class JourneyTimesError extends Error {
  constructor(problem: string) {
    super(`${JOURNEYS_BASELINE_PATH}: ${problem}`);
  }
}

export function parseJourneyTimes(raw: string): JourneyTimes {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new JourneyTimesError('is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new JourneyTimesError('must be an object');
  const out: JourneyTimes = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new JourneyTimesError(`"${name}" must be a number of seconds, 0 or more`);
    out[name] = value;
  }
  return out;
}

export function renderJourneyTimes(times: JourneyTimes): string {
  const sorted = Object.fromEntries(Object.entries(times).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

/** Seconds to a hundredth, so a record does not churn on noise below it. */
export const roundSeconds = (ms: number): number => Math.round(ms / 10) / 100;

const finding = (detail: string): Finding => ({file: JOURNEYS_BASELINE_PATH, line: 1, rule: 'journey-slower', opinion: TIMED_OPINION, detail});

export interface TimeVerdict {
  findings: Finding[];
  gaps: Gap[];
}

/** One measurement and two more: a busy machine is slow once, a slower journey is slow each time. */
const MAX_MEASUREMENTS = 3;

const isOver = (seconds: number, record: number, tolerance: number): boolean => seconds > record * (1 + tolerance);

/** Whether a journey is measured again: every time so far is over its limit and a try is left. */
export function measuresAgain(measured: number[], record: number | undefined, tolerance: number): boolean {
  return record !== undefined && measured.length < MAX_MEASUREMENTS && measured.every(s => isOver(s, record, tolerance));
}

/** One journey's times against its record: every one slower by more than the tolerance is a finding, no record is a gap. */
export function judgeTime(journey: Journey, measured: number[], record: number | undefined, tolerance: number): TimeVerdict {
  const all = measured.map(s => `${s}s`).join(', ');
  if (record === undefined) {
    return {
      findings: [],
      gaps: [{file: JOURNEYS_BASELINE_PATH, opinion: TIMED_OPINION, modality: 'SHOULD', detail: `journey "${journey.name}" has no recorded time (it took ${all}); run "check journeys --update"`}],
    };
  }
  if (measured.every(s => isOver(s, record, tolerance))) {
    const share = Math.round(tolerance * 100);
    return {findings: [finding(`journey "${journey.name}" took ${all}, each more than ${share}% over its recorded ${record}s`)], gaps: []};
  }
  return {findings: [], gaps: []};
}

export interface TimesUpdate {
  times: JourneyTimes;
  /** Names whose time was written or moved. */
  moved: string[];
  /** One sentence per journey not written: slower than recorded, or not timed. */
  refused: string[];
  /** Names recorded slower than before, because `--slower` was given. */
  loosened: string[];
}

/** The record after an update: a new or faster time is written; a slower one only with `slower`. */
export function updateTimes(timings: JourneyTiming[], record: JourneyTimes, slower: boolean): TimesUpdate {
  const times: JourneyTimes = {...record};
  const out: TimesUpdate = {times, moved: [], refused: [], loosened: []};
  for (const {name, seconds} of timings) {
    if (seconds === null) {
      out.refused.push(`journey "${name}" not updated: it did not pass, so it has no time`);
      continue;
    }
    const old = record[name];
    if (old === seconds) continue;
    if (old !== undefined && seconds > old) {
      if (!slower) {
        out.refused.push(`journey "${name}" not updated: ${seconds}s is slower than the recorded ${old}s; pass --slower to loosen the record`);
        continue;
      }
      out.loosened.push(name);
    }
    times[name] = seconds;
    out.moved.push(name);
  }
  return out;
}
