/**
 * `check tests` and `check coverage`: a fix lands with the test that failed
 * before it, unit tests stay off the network and out of child processes, and
 * coverage never goes down. Every rule is pure over parsed inputs; the I/O
 * lives in testing-check.ts.
 */

import {isAbsolute, relative, resolve} from 'path';

import {globToRegExp, type Finding} from '../waivers';

export const TESTING_PATH = '.forger/testing.json';
const FIX_OPINION = 'testing.fix-with-test';
const NO_NETWORK_OPINION = 'testing.no-network';
const COVERAGE_OPINION = 'testing.coverage-ratchet';

export interface TestingConfig {
  /** Globs of test files. */
  test_paths: string[];
  /** Globs of test files that may touch the network or spawn processes. */
  integration_paths: string[];
  /** Module names a unit test must not import. */
  network_modules: string[];
  /** Runtime calls, such as `Bun.spawn` or `fetch`, a unit test must not make. */
  runtime_calls: string[];
  /** The coverage reports (lcov) the project's test commands write; the config takes one path or a list. */
  coverage_report: string[];
  /** The generated file holding the coverage ratchet. */
  coverage_baseline: string;
  /** A percentage for lines and for functions that every counted file must reach. */
  coverage_floor?: {lines: number; functions: number} | undefined;
  /** Files the floor does not apply to, each with the reason. */
  coverage_exclude: CoverageExclusion[];
}

interface CoverageExclusion {
  path: string;
  reason: string;
}

export class TestingConfigError extends Error {
  constructor(problem: string) {
    super(`${TESTING_PATH}: ${problem}`);
  }
}

function strings(v: unknown, name: string): string[] {
  if (!Array.isArray(v) || v.some(s => typeof s !== 'string' || s.trim() === '')) {
    throw new TestingConfigError(`"${name}" must be a list of non-empty strings`);
  }
  return (v as string[]).map(s => s.trim());
}

function text(v: unknown, name: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new TestingConfigError(`"${name}" must be a non-empty string`);
  return v.trim();
}

function reportsOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [text(v, 'coverage_report')];
  if (v.length === 0) throw new TestingConfigError('"coverage_report" must name at least one report');
  return strings(v, 'coverage_report');
}

function percentOf(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) throw new TestingConfigError(`"${name}" must be a percentage from 0 to 100`);
  return v;
}

function floorOf(v: unknown): TestingConfig['coverage_floor'] {
  if (v === undefined) return undefined;
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new TestingConfigError('"coverage_floor" must be an object with "lines" and "functions"');
  const o = v as Record<string, unknown>;
  return {lines: percentOf(o.lines, 'coverage_floor.lines'), functions: percentOf(o.functions, 'coverage_floor.functions')};
}

function exclusionsOf(v: unknown): CoverageExclusion[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new TestingConfigError('"coverage_exclude" must be a list of {path, reason}');
  return v.map((e, i) => {
    const o = (typeof e === 'object' && e !== null ? e : {}) as Record<string, unknown>;
    if (typeof o.path !== 'string' || o.path.trim() === '') throw new TestingConfigError(`"coverage_exclude[${i}]" needs a path`);
    if (typeof o.reason !== 'string' || o.reason.trim() === '') throw new TestingConfigError(`"coverage_exclude[${i}]" (${o.path}) needs a reason: say why this file is not covered`);
    return {path: o.path.trim(), reason: o.reason.trim()};
  });
}

/** Parsed once at the boundary: a bad shape is an error, never a quiet pass. */
export function parseTestingConfig(raw: string): TestingConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TestingConfigError('is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new TestingConfigError('must be an object');
  const obj = parsed as Record<string, unknown>;
  return {
    coverage_floor: floorOf(obj.coverage_floor),
    coverage_exclude: exclusionsOf(obj.coverage_exclude),
    test_paths: strings(obj.test_paths, 'test_paths'),
    integration_paths: strings(obj.integration_paths, 'integration_paths'),
    network_modules: strings(obj.network_modules, 'network_modules'),
    runtime_calls: obj.runtime_calls === undefined ? [] : strings(obj.runtime_calls, 'runtime_calls'),
    coverage_report: reportsOf(obj.coverage_report),
    coverage_baseline: text(obj.coverage_baseline, 'coverage_baseline'),
  };
}

/** A conventional-commit subject of type `fix`, with or without a scope or `!`. */
export function isFixSubject(subject: string): boolean {
  return /^fix(?:\([^)]*\))?!?:/.test(subject.trim());
}

/** A branch with a `fix:` commit must add or change a test file. */
export function checkFixHasTest(subjects: string[], changedPaths: string[], config: TestingConfig): Finding[] {
  const fix = subjects.find(isFixSubject);
  if (fix === undefined) return [];
  const tests = config.test_paths.map(globToRegExp);
  if (changedPaths.some(p => tests.some(re => re.test(p)))) return [];
  return [
    {
      file: '.',
      line: 1,
      rule: 'fix-without-test',
      opinion: FIX_OPINION,
      detail: `the branch has a fix commit ("${fix.trim()}") but adds or changes no test under ${config.test_paths.join(', ')}`,
    },
  ];
}

const IMPORT_SPEC = [
  /\bfrom\s+['"]([^'"]+)['"]/g,
  /\bimport\s+['"]([^'"]+)['"]/g,
  /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
];

function moduleName(spec: string): string {
  return spec.replace(/^node:/, '');
}

/** Whether an import specifier names a forbidden module or one of its subpaths. */
export function isForbiddenModule(spec: string, forbidden: string[]): boolean {
  const name = moduleName(spec);
  return forbidden.some(m => name === m || name.startsWith(`${m}/`));
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A call to `name(`; a bare name is not a method of something else. */
function callPattern(name: string): RegExp {
  const lead = name.includes('.') ? '' : '(?<![\\w.$])';
  return new RegExp(`${lead}${escapeRe(name)}\\s*\\(`);
}

export interface TestFile {
  path: string;
  content: string;
}

export function checkNoNetwork(files: TestFile[], config: TestingConfig): Finding[] {
  const tests = config.test_paths.map(globToRegExp);
  const integration = config.integration_paths.map(globToRegExp);
  const findings: Finding[] = [];
  for (const f of files) {
    if (!tests.some(re => re.test(f.path)) || integration.some(re => re.test(f.path))) continue;
    const calls = config.runtime_calls.map(name => ({name, re: callPattern(name)}));
    f.content.split('\n').forEach((line, i) => {
      if (!/^\s*(\/\/|\*|\/\*)/.test(line)) {
        for (const c of calls) {
          if (!c.re.test(line)) continue;
          findings.push({
            file: f.path,
            line: i + 1,
            rule: c.name,
            opinion: NO_NETWORK_OPINION,
            detail: `a unit test calls ${c.name}; use a fake, or move this test under ${config.integration_paths.join(', ')}`,
          });
        }
      }
      const seen = new Set<string>();
      for (const re of IMPORT_SPEC) {
        for (const m of line.matchAll(new RegExp(re.source, 'g'))) {
          const spec = m[1];
          if (spec === undefined) continue;
          const name = moduleName(spec);
          if (!seen.has(name) && isForbiddenModule(name, config.network_modules)) {
            seen.add(name);
            findings.push({
              file: f.path,
              line: i + 1,
              rule: name,
              opinion: NO_NETWORK_OPINION,
              detail: `a unit test imports ${name}; test adapters on recorded output, or move this test under ${config.integration_paths.join(', ')}`,
            });
          }
        }
      }
    });
  }
  return findings;
}

export interface Coverage {
  found: number;
  hit: number;
}

/** One source file of an lcov report: its line and function totals. */
export interface FileCoverage {
  path: string;
  lines: Coverage;
  functions: Coverage;
}

/**
 * The files of an lcov report that lie inside the repository. A path in the
 * report is relative to the directory the tests ran in (`sourceRoot`); an entry
 * that resolves outside `projectRoot`, such as a temporary file a test wrote,
 * is not the project's source and is dropped.
 */
export function parseLcovFiles(report: string, sourceRoot: string, projectRoot: string): FileCoverage[] {
  const files = new Map<string, FileCoverage>();
  let current: FileCoverage | null = null;
  for (const line of report.split('\n')) {
    const sf = /^SF:(.+?)\s*$/.exec(line);
    if (sf) {
      const sfPath = sf[1] ?? '';
      const rel = relative(projectRoot, isAbsolute(sfPath) ? sfPath : resolve(sourceRoot, sfPath));
      if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
        current = null;
        continue;
      }
      const path = rel.split('\\').join('/');
      current = files.get(path) ?? {path, lines: {found: 0, hit: 0}, functions: {found: 0, hit: 0}};
      files.set(path, current);
      continue;
    }
    const m = /^(LF|LH|FNF|FNH):(\d+)\s*$/.exec(line);
    if (!m || current === null) continue;
    const n = Number(m[2]);
    if (m[1] === 'LF') current.lines.found += n;
    else if (m[1] === 'LH') current.lines.hit += n;
    else if (m[1] === 'FNF') current.functions.found += n;
    else current.functions.hit += n;
  }
  return [...files.values()];
}

export interface CoverageTotals {
  lines: Coverage;
  functions: Coverage;
}

/** Totals over the counted files. A report with no instrumented lines is an error, not a pass. */
export function totalsOf(files: FileCoverage[]): CoverageTotals {
  const t: CoverageTotals = {lines: {found: 0, hit: 0}, functions: {found: 0, hit: 0}};
  for (const f of files) {
    t.lines.found += f.lines.found;
    t.lines.hit += f.lines.hit;
    t.functions.found += f.functions.found;
    t.functions.hit += f.functions.hit;
  }
  if (t.lines.found === 0) throw new Error('The coverage report has no instrumented lines');
  return t;
}

/** Line totals of an lcov report, every entry counted. */
export function parseLcov(report: string): Coverage {
  let found = 0;
  let hit = 0;
  for (const line of report.split('\n')) {
    const m = /^(LF|LH):(\d+)\s*$/.exec(line);
    if (!m) continue;
    if (m[1] === 'LF') found += Number(m[2]);
    else hit += Number(m[2]);
  }
  if (found === 0) throw new Error('The coverage report has no instrumented lines');
  return {found, hit};
}

/** Coverage in hundredths of a percent, rounded down so rounding never hides a drop. */
export function basisPoints(c: Coverage): number {
  return Math.floor((c.hit * 10000) / c.found);
}

/** The two held figures in hundredths of a percent; functions is null when the report carries none. */
export interface Measured {
  lines: number;
  functions: number | null;
}

export function measuredOf(t: CoverageTotals): Measured {
  return {lines: basisPoints(t.lines), functions: t.functions.found === 0 ? null : basisPoints(t.functions)};
}

export interface Baseline {
  line_coverage: number;
  /** Absent in a baseline written before functions were held; the next --update records it. */
  function_coverage?: number;
}

function validPercent(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
}

export function parseBaseline(raw: string, path: string): Baseline {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${path} is not valid JSON; regenerate it with check coverage --update`);
  }
  const o = (parsed ?? {}) as {line_coverage?: unknown; function_coverage?: unknown};
  if (!validPercent(o.line_coverage)) {
    throw new Error(`${path} must hold a "line_coverage" percentage; regenerate it with check coverage --update`);
  }
  if (o.function_coverage === undefined) return {line_coverage: o.line_coverage};
  if (!validPercent(o.function_coverage)) {
    throw new Error(`${path} "function_coverage" must be a percentage; regenerate it with check coverage --update`);
  }
  return {line_coverage: o.line_coverage, function_coverage: o.function_coverage};
}

export function renderBaseline(b: {lines: number; functions: number | null}): string {
  const out: Baseline = {line_coverage: b.lines / 100};
  if (b.functions !== null) out.function_coverage = b.functions / 100;
  return `${JSON.stringify(out, null, 2)}\n`;
}

function percent(bp: number): string {
  return (bp / 100).toFixed(2);
}

const bpOf = (pct: number): number => Math.round(pct * 100);

export function checkCoverage(current: Measured, baseline: Baseline | null, baselinePath: string): Finding[] {
  if (baseline === null) {
    return [{file: baselinePath, line: 1, rule: 'no-baseline', opinion: COVERAGE_OPINION, detail: 'no coverage baseline; run check coverage --update to create it'}];
  }
  const findings: Finding[] = [];
  const held: Array<[string, string, number | null, number | undefined]> = [
    ['line', 'coverage-dropped', current.lines, baseline.line_coverage],
    ['function', 'function-coverage-dropped', current.functions, baseline.function_coverage],
  ];
  for (const [what, rule, now, was] of held) {
    if (now === null || was === undefined || now >= bpOf(was)) continue;
    findings.push({
      file: baselinePath,
      line: 1,
      rule,
      opinion: COVERAGE_OPINION,
      detail: `${what} coverage is ${percent(now)}%, below the baseline ${percent(bpOf(was))}%; add tests rather than lower the baseline`,
    });
  }
  return findings;
}

/** The baseline to write on --update: created if absent, raised if either figure rose or one is new, never lowered. */
export function nextBaseline(current: Measured, baseline: Baseline | null): Measured | null {
  if (baseline === null) return current;
  const lines = Math.max(current.lines, bpOf(baseline.line_coverage));
  const was = baseline.function_coverage === undefined ? null : bpOf(baseline.function_coverage);
  const functions = current.functions === null ? was : was === null ? current.functions : Math.max(current.functions, was);
  if (lines === bpOf(baseline.line_coverage) && functions === was) return null;
  return {lines, functions};
}

const ratio = (c: Coverage): number => (c.found === 0 ? 100 : (c.hit * 100) / c.found);

/** Files outside the exclusions that miss the floor on lines or functions, each named once. */
export function checkFloor(files: FileCoverage[], config: TestingConfig): Finding[] {
  const floor = config.coverage_floor;
  if (floor === undefined) return [];
  const excluded = config.coverage_exclude.map(e => globToRegExp(e.path));
  const findings: Finding[] = [];
  for (const f of files) {
    if (excluded.some(re => re.test(f.path))) continue;
    const below: string[] = [];
    if (ratio(f.lines) < floor.lines) below.push(`lines ${f.lines.hit}/${f.lines.found} (floor ${floor.lines}%)`);
    if (ratio(f.functions) < floor.functions) below.push(`functions ${f.functions.hit}/${f.functions.found} (floor ${floor.functions}%)`);
    if (below.length > 0) {
      findings.push({file: f.path, line: 1, rule: 'below-coverage-floor', opinion: COVERAGE_OPINION, detail: `${below.join(', ')}; add tests, or list the file under coverage_exclude with a reason`});
    }
  }
  return findings;
}

export function excludedFiles(files: FileCoverage[], config: TestingConfig): Array<{path: string; reason: string}> {
  return files.flatMap(f => {
    const hit = config.coverage_exclude.find(e => globToRegExp(e.path).test(f.path));
    return hit ? [{path: f.path, reason: hit.reason}] : [];
  });
}

/** Uncovered lines plus functions never called, over the files under `path`. */
export function uncoveredUnder(files: FileCoverage[], path: string): number {
  const prefix = path.replace(/\/+$/, '');
  return files
    .filter(f => prefix === '' || prefix === '.' || f.path === prefix || f.path.startsWith(`${prefix}/`))
    .reduce((n, f) => n + (f.lines.found - f.lines.hit) + (f.functions.found - f.functions.hit), 0);
}

/** Files below full coverage, with their two counts, most uncovered first. */
export function gapLines(files: FileCoverage[]): string[] {
  return files
    .filter(f => f.lines.hit < f.lines.found || f.functions.hit < f.functions.found)
    .sort((a, b) => b.lines.found - b.lines.hit + (b.functions.found - b.functions.hit) - (a.lines.found - a.lines.hit + (a.functions.found - a.functions.hit)) || a.path.localeCompare(b.path))
    .map(f => `${f.path}: lines ${f.lines.hit}/${f.lines.found}, functions ${f.functions.hit}/${f.functions.found}`);
}
