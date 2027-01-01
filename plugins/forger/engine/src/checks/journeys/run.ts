/**
 * The I/O half of `check journeys`: starts the app when the config says so,
 * waits for it, runs each journey's command in order and stops the app, even
 * when a journey fails. Every command goes through the injected runner.
 */

import {existsSync, readFileSync, writeFileSync} from 'fs';

import {forgerPath} from '../../config';
import type {CommandRunner} from '../../ports';
import type {Gap} from '../gaps';
import type {Finding} from '../waivers';
import {
  JOURNEYS_PATH,
  exitShellCommand,
  judgeJourney,
  judgeReady,
  judgeStart,
  namedGaps,
  parseJourneysConfig,
  parsePid,
  startShellCommand,
  stopShellCommand,
  waitShellCommand,
  type Journey,
  type JourneysConfig,
} from './journeys';
import {
  JOURNEYS_BASELINE_PATH,
  judgeTime,
  measuresAgain,
  parseJourneyTimes,
  renderJourneyTimes,
  roundSeconds,
  updateTimes,
  type JourneyTimes,
  type JourneyTiming,
  type TimesUpdate,
} from './timing';

/** Milliseconds from any fixed point; a test replaces it. */
export type Clock = () => number;

export function loadJourneysConfig(projectRoot: string): JourneysConfig {
  const file = forgerPath(projectRoot, JOURNEYS_PATH);
  if (!existsSync(file)) throw new Error(`${JOURNEYS_PATH} not found; the journeys pack's config is required`);
  return parseJourneysConfig(readFileSync(file, 'utf-8'));
}

/** The journeys of a project; none when it has no config, so `facts --guards` works without the pack. */
export function journeysOf(projectRoot: string): JourneysConfig['journeys'] {
  return existsSync(forgerPath(projectRoot, JOURNEYS_PATH)) ? loadJourneysConfig(projectRoot).journeys : [];
}

function loadTimes(projectRoot: string): JourneyTimes {
  const file = forgerPath(projectRoot, JOURNEYS_BASELINE_PATH);
  return existsSync(file) ? parseJourneyTimes(readFileSync(file, 'utf-8')) : {};
}

interface Run {
  findings: Finding[];
  /** One entry per journey that was run; null seconds when it did not exit 0. */
  timings: JourneyTiming[];
}

type Again = (journey: Journey, measured: number[]) => boolean;

function measureJourney(journey: Journey, run: CommandRunner, clock: Clock, again: Again): {findings: Finding[]; timing: JourneyTiming} {
  const measured: number[] = [];
  let findings: Finding[];
  do {
    const began = clock();
    findings = judgeJourney(journey, run(exitShellCommand(journey.command)));
    const seconds = roundSeconds(clock() - began);
    if (findings.length === 0) measured.push(seconds);
  } while (findings.length === 0 && again(journey, measured));
  const seconds = findings.length === 0 ? (measured.pop() ?? null) : null;
  return {findings, timing: {name: journey.name, seconds, ...(measured.length > 0 ? {slow: measured} : {})}};
}

function runJourneys(config: JourneysConfig, run: CommandRunner, clock: Clock, again: Again): Run {
  let pid: number | null = null;
  try {
    if (config.start !== undefined) {
      pid = parsePid(run(startShellCommand(config.start)));
      if (pid === null) return {findings: judgeStart(config), timings: []};
    }
    if (config.ready !== undefined) {
      const notReady = judgeReady(config, run(waitShellCommand(config.ready, config.ready_seconds)));
      if (notReady.length > 0) return {findings: notReady, timings: []};
    }
    const out: Run = {findings: [], timings: []};
    for (const j of config.journeys) {
      const {findings, timing} = measureJourney(j, run, clock, again);
      out.findings.push(...findings);
      out.timings.push(timing);
    }
    return out;
  } finally {
    if (pid !== null) run(stopShellCommand(pid));
  }
}

export interface JourneysOutput {
  findings: Finding[];
  gaps: Gap[];
  timings: JourneyTiming[];
}

export function runJourneysCheck(projectRoot: string, run: CommandRunner, clock: Clock = Date.now): JourneysOutput {
  const config = loadJourneysConfig(projectRoot);
  if (config.journeys.length === 0) return {findings: [], gaps: namedGaps(config), timings: []};
  const record = loadTimes(projectRoot);
  const {findings, timings} = runJourneys(config, run, clock, (j, measured) => measuresAgain(measured, record[j.name], config.time_tolerance));
  const verdicts = timings.flatMap(t => {
    const journey = config.journeys.find(j => j.name === t.name);
    return journey && t.seconds !== null ? [judgeTime(journey, [...(t.slow ?? []), t.seconds], record[t.name], config.time_tolerance)] : [];
  });
  return {findings: [...findings, ...verdicts.flatMap(v => v.findings)], gaps: verdicts.flatMap(v => v.gaps), timings};
}

/** Records new and faster times; a slower one only when `slower` is given. */
export function updateJourneyTimes(projectRoot: string, run: CommandRunner, slower: boolean, clock: Clock = Date.now): TimesUpdate & {findings: Finding[]} {
  const config = loadJourneysConfig(projectRoot);
  const {findings, timings} = config.journeys.length === 0 ? {findings: [], timings: []} : runJourneys(config, run, clock, () => false);
  const update = updateTimes(timings, loadTimes(projectRoot), slower);
  if (update.moved.length > 0) writeFileSync(forgerPath(projectRoot, JOURNEYS_BASELINE_PATH), renderJourneyTimes(update.times));
  return {...update, findings};
}
