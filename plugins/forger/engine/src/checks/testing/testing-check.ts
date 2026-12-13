/**
 * The I/O half of `check tests` and `check coverage`: reads the branch's
 * commits and diff against the merge-base, the repository's test files and the
 * coverage report, and hands them to the pure rules. A missing config, an
 * unresolvable base or a missing report is an error, never a pass.
 */

import {existsSync, readFileSync, writeFileSync} from 'fs';
import {basename, dirname, join} from 'path';

import {loadConfig} from '../../config';
import {parseNameStatus} from '../decisions';
import type {CommandRunner} from '../../ports';
import {
  TESTING_PATH,
  checkCoverage,
  checkFixHasTest,
  checkFloor,
  checkNoNetwork,
  excludedFiles,
  gapLines,
  measuredOf,
  nextBaseline,
  parseBaseline,
  parseLcovFiles,
  parseTestingConfig,
  renderBaseline,
  totalsOf,
  uncoveredUnder,
  type Baseline,
  type FileCoverage,
  type Measured,
  type TestingConfig,
} from './testing';
import {globToRegExp, type Finding} from '../waivers';
import {forgerPath} from '../../config';

function readConfig(projectRoot: string): TestingConfig {
  const path = forgerPath(projectRoot, TESTING_PATH);
  if (!existsSync(path)) throw new Error(`${TESTING_PATH} not found; the testing pack's config is required`);
  return parseTestingConfig(readFileSync(path, 'utf-8'));
}

function mergeBase(run: CommandRunner, base: string): string {
  for (const ref of [base, `origin/${base}`]) {
    const sha = run(`git merge-base ${ref} HEAD`);
    if (sha !== '') return sha;
  }
  throw new Error(`Cannot find a merge-base with ${base}; fetch the base branch first`);
}

export function runTestsCheck(projectRoot: string, run: CommandRunner): Finding[] {
  const config = readConfig(projectRoot);
  const mb = mergeBase(run, loadConfig(projectRoot).base_branch);
  const subjects = run(`git log --format=%s ${mb}..HEAD`).split('\n').filter(s => s !== '');
  const changes = parseNameStatus(run(`git diff --name-status --no-renames ${mb}`)).filter(c => c.status !== 'deleted');
  const untracked = run('git ls-files --others --exclude-standard').split('\n').filter(p => p !== '');
  const changed = [...new Set([...changes.map(c => c.path), ...untracked])].filter(p => existsSync(join(projectRoot, p)));

  const tracked = run('git ls-files').split('\n').filter(p => p !== '');
  const testGlobs = config.test_paths.map(globToRegExp);
  const files = [...new Set([...tracked, ...untracked])]
    .filter(p => testGlobs.some(re => re.test(p)))
    .filter(p => existsSync(join(projectRoot, p)))
    .map(path => ({path, content: readFileSync(join(projectRoot, path), 'utf-8')}));
  return [...checkFixHasTest(subjects, changed, config), ...checkNoNetwork(files, config)];
}

function readBaseline(projectRoot: string, config: TestingConfig): Baseline | null {
  const path = forgerPath(projectRoot, config.coverage_baseline);
  return existsSync(path) ? parseBaseline(readFileSync(path, 'utf-8'), config.coverage_baseline) : null;
}

/** The report's files inside the repository; its paths are relative to the directory holding its `coverage/` folder, or to the report's own folder otherwise. */
function coverageFiles(projectRoot: string, config: TestingConfig): FileCoverage[] {
  const path = join(projectRoot, config.coverage_report);
  if (!existsSync(path)) throw new Error(`Coverage report ${config.coverage_report} not found; run the tests with lcov coverage first`);
  const folder = dirname(path);
  return parseLcovFiles(readFileSync(path, 'utf-8'), basename(folder) === 'coverage' ? dirname(folder) : folder, projectRoot);
}

export function runCoverageCheck(projectRoot: string, _run: CommandRunner): Finding[] {
  const config = readConfig(projectRoot);
  const files = coverageFiles(projectRoot, config);
  return [...checkCoverage(measuredOf(totalsOf(files)), readBaseline(projectRoot, config), config.coverage_baseline), ...checkFloor(files, config)];
}

/** The files the floor skips, with their reasons: printed on every run so an exclusion stays visible. */
export function coverageExclusions(projectRoot: string): Array<{path: string; reason: string}> {
  const config = readConfig(projectRoot);
  return excludedFiles(coverageFiles(projectRoot, config), config);
}

/** The uncovered count under a path, or the per-file gap lines. */
export function coverageGaps(projectRoot: string, under: string | null): string {
  const files = coverageFiles(projectRoot, readConfig(projectRoot));
  return under === null ? gapLines(files).join('\n') : String(uncoveredUnder(files, under));
}

/** Raises the baseline to the current coverage; returns the new figures, or null when nothing changed. */
export function updateCoverageBaseline(projectRoot: string): Measured | null {
  const config = readConfig(projectRoot);
  const next = nextBaseline(measuredOf(totalsOf(coverageFiles(projectRoot, config))), readBaseline(projectRoot, config));
  if (next !== null) writeFileSync(forgerPath(projectRoot, config.coverage_baseline), renderBaseline(next));
  return next;
}
