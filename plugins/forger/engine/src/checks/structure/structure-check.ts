/**
 * The I/O half of `check structure`: lists the project's files, reads the
 * config and baseline, and on a branch compares the baseline with the
 * merge-base's. A missing config or an unresolvable base is an error, never a
 * pass.
 */

import {existsSync, readFileSync, writeFileSync} from 'fs';
import {join} from 'path';

import {forgerPath, loadConfig} from '../../config';
import type {CommandRunner, Tracker} from '../../ports';
import {mergeBase} from '../decisions';
import {projectFiles} from '../files';
import {unreadGaps, unreadSources, type Gap, type UnreadSource} from '../gaps';
import {decisionsOfBranch, withoutDecided} from '../guards';
import type {Finding} from '../waivers';
import {STRUCTURE_BASELINE_PATH, baselineGrew, classify, parseStructureBaseline, renderStructureBaseline, shrink, type StructureBaseline} from './baseline';
import {extractorFor} from '../arch';
import {parseStructureConfig, STRUCTURE_PATH, type StructureConfig} from './config';
import {growthFrom, measureLengths, type LengthWarning} from './length';
import {observe, sourceFiles, toFinding, type Observation} from './structure';

const STRUCTURE_IMPORTS_OPINION = 'structure.import-rules';

export interface StructureOutput {
  findings: Finding[];
  /** Recorded findings, then the long files; only the latter carry `lines` and `marked`. */
  warnings: Array<Finding & Partial<Pick<LengthWarning, 'lines' | 'marked'>>>;
  gaps: Gap[];
}

function readConfig(projectRoot: string): StructureConfig {
  const path = forgerPath(projectRoot, STRUCTURE_PATH);
  if (!existsSync(path)) throw new Error(`${STRUCTURE_PATH} not found; the structure pack's config is required`);
  return parseStructureConfig(readFileSync(path, 'utf-8'));
}

function readBaseline(projectRoot: string): StructureBaseline | null {
  const path = forgerPath(projectRoot, STRUCTURE_BASELINE_PATH);
  return existsSync(path) ? parseStructureBaseline(readFileSync(path, 'utf-8')) : null;
}

/** Source files the import rules and the shim rule cannot read, by extension. */
export function structureUnread(projectRoot: string, run: CommandRunner): UnreadSource[] {
  const config = readConfig(projectRoot);
  const paths = projectFiles(run).filter(p => existsSync(join(projectRoot, p)));
  return unreadSources(sourceFiles(paths, config).sources, p => extractorFor(p) !== null, config.source_extensions);
}

function observations(projectRoot: string, run: CommandRunner): Observation[] {
  const config = readConfig(projectRoot);
  const paths = projectFiles(run).filter(p => existsSync(join(projectRoot, p)));
  return observe(paths, config, p => readFileSync(join(projectRoot, p), 'utf-8'));
}

/** The baseline at the merge-base, or null when the branch is what first adds it. */
function baselineAtBase(projectRoot: string, run: CommandRunner): StructureBaseline | null {
  const mb = mergeBase(run, loadConfig(projectRoot).base_branch);
  let text = '';
  try {
    text = run(`git show ${mb}:${STRUCTURE_BASELINE_PATH}`);
  } catch {
    return null;
  }
  return text.trim() === '' ? null : parseStructureBaseline(text);
}

/**
 * Where the branch left the base. A local base ref that lags the remote's would
 * count other tickets' merged lines as this branch's, so of the two merge-bases
 * the later one is taken.
 */
function branchPoint(run: CommandRunner, base: string): string {
  const found = [base, `origin/${base}`].map(ref => run(`git merge-base ${ref} HEAD`)).filter(sha => sha !== '');
  if (new Set(found).size < 2) return found[0] ?? mergeBase(run, base);
  return run(`git merge-base --independent ${found.join(' ')}`).split('\n')[0] || (found[0] ?? mergeBase(run, base));
}

/**
 * How many lines each file gained on the branch, working tree included. Null
 * when the base cannot be read: a length is only ever a warning, so that must
 * not fail the check.
 */
function branchGrowth(projectRoot: string, run: CommandRunner): ((path: string, lines: number) => number) | null {
  try {
    const mb = branchPoint(run, loadConfig(projectRoot).base_branch);
    const growth = growthFrom(run(`git diff --numstat -M ${mb}`));
    const untracked = new Set(run('git ls-files --others --exclude-standard').split('\n'));
    return (path, lines) => (untracked.has(path) ? lines : (growth.get(path) ?? 0));
  } catch {
    return null;
  }
}

function lengthWarnings(projectRoot: string, run: CommandRunner, inRun: boolean): LengthWarning[] {
  const config = readConfig(projectRoot);
  const paths = projectFiles(run).filter(p => existsSync(join(projectRoot, p)));
  const read = (p: string) => readFileSync(join(projectRoot, p), 'utf-8');
  return measureLengths(sourceFiles(paths, config), config, read, inRun ? branchGrowth(projectRoot, run) : undefined);
}

export function runStructureCheck(projectRoot: string, run: CommandRunner, tracker?: Tracker, options: {inRun?: boolean} = {}): StructureOutput {
  const baseline = readBaseline(projectRoot);
  const {fresh, recorded} = classify(observations(projectRoot, run), baseline);
  const findings = fresh.map(toFinding);
  if (baseline) {
    const before = baselineAtBase(projectRoot, run);
    if (before) findings.push(...withoutDecided(baselineGrew(before, baseline), decisionsOfBranch(run, tracker)));
  }
  const warnings = [...recorded.map(toFinding), ...lengthWarnings(projectRoot, run, options.inRun ?? false)];
  return {findings, warnings, gaps: unreadGaps(structureUnread(projectRoot, run), STRUCTURE_IMPORTS_OPINION)};
}

/** Writes the baseline from the current findings; refuses when one exists. */
export function writeStructureBaseline(projectRoot: string, run: CommandRunner): number {
  const path = forgerPath(projectRoot, STRUCTURE_BASELINE_PATH);
  if (existsSync(path)) throw new Error(`${STRUCTURE_BASELINE_PATH} already exists; use "check structure --update" to drop entries that no longer hold`);
  const current = observations(projectRoot, run);
  writeFileSync(path, renderStructureBaseline(current));
  return current.length;
}

/** Drops baseline entries that no longer hold; returns how many were removed. */
export function updateStructureBaseline(projectRoot: string, run: CommandRunner): number {
  const baseline = readBaseline(projectRoot);
  if (!baseline) throw new Error(`${STRUCTURE_BASELINE_PATH} not found; write it first with "check structure --baseline"`);
  const next = shrink(observations(projectRoot, run), baseline);
  const removed = baseline.entries.length - next.entries.length;
  writeFileSync(forgerPath(projectRoot, STRUCTURE_BASELINE_PATH), `${JSON.stringify(next, null, 2)}\n`);
  return removed;
}
