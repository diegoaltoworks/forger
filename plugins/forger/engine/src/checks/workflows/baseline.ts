/**
 * The ratchet of the ci pack. With no baseline every finding is a warning. A
 * baseline records today's: a recorded one still warns, a new one fails, and
 * the record only shrinks. Pure over parsed text.
 */

import type {Finding} from '../waivers';
import {CACHE_OPINION, RUNTIME_OPINION, type Observation} from './rules';

export const CI_BASELINE_PATH = '.forger/ci-baseline.json';

interface Entry {
  rule: string;
  path: string;
  key: string;
}

export interface CiBaseline {
  entries: Entry[];
}

class CiBaselineError extends Error {
  constructor(problem: string) {
    super(`${CI_BASELINE_PATH}: ${problem}`);
  }
}

export function parseCiBaseline(text: string): CiBaseline {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CiBaselineError('is not valid JSON');
  }
  const list = (raw as {entries?: unknown} | null)?.entries;
  if (!Array.isArray(list)) throw new CiBaselineError('must be an object with an "entries" list');
  return {
    entries: list.map((e, i): Entry => {
      const {rule, path, key} = (e ?? {}) as Partial<Entry>;
      if ((rule !== RUNTIME_OPINION && rule !== CACHE_OPINION) || typeof path !== 'string' || typeof key !== 'string') throw new CiBaselineError(`entries[${i}] needs a known "rule", a "path" and a "key"`);
      return {rule, path, key};
    }),
  };
}

const identity = (e: Entry): string => `${e.rule}|${e.path}|${e.key}`;
const entryOf = (o: Observation): Entry => ({rule: o.rule, path: o.file, key: o.key});

export function renderCiBaseline(baseline: CiBaseline): string {
  const unique = new Map(baseline.entries.map(e => [identity(e), e]));
  return `${JSON.stringify({entries: [...unique.keys()].sort().map(k => unique.get(k))}, null, 2)}\n`;
}

export function baselineOf(observations: Observation[]): CiBaseline {
  return {entries: observations.map(entryOf)};
}

const toFinding = ({key: _key, ...finding}: Observation): Finding => finding;

/** What fails and what only warns. */
export function classifyCi(observations: Observation[], baseline: CiBaseline | null): {findings: Finding[]; warnings: Finding[]} {
  if (!baseline) return {findings: [], warnings: observations.map(toFinding)};
  const known = new Set(baseline.entries.map(identity));
  const recorded = (o: Observation) => known.has(identity(entryOf(o)));
  return {findings: observations.filter(o => !recorded(o)).map(toFinding), warnings: observations.filter(recorded).map(toFinding)};
}

/** The baseline after `--update`: the entries that still hold, with nothing added. */
export function shrinkCi(observations: Observation[], baseline: CiBaseline): CiBaseline {
  const current = new Set(observations.map(o => identity(entryOf(o))));
  return {entries: baseline.entries.filter(e => current.has(identity(e)))};
}

/** A finding for every entry the branch's baseline gained over the merge-base's. */
export function ciBaselineGrew(before: CiBaseline, after: CiBaseline): Finding[] {
  const old = new Set(before.entries.map(identity));
  return after.entries
    .filter(e => !old.has(identity(e)))
    .map(e => ({
      file: CI_BASELINE_PATH,
      line: 1,
      rule: e.rule,
      opinion: e.rule,
      detail: `an entry for ${e.path} was added; fix the workflow instead, or ask the owner, who records the answer with "decide <n>", and the ticket's Decisions then name ${CI_BASELINE_PATH}`,
    }));
}
