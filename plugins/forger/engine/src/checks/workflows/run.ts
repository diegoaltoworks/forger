/**
 * The I/O half of `check ci`: lists the project's files, reads the workflows,
 * the config and the baseline. What it cannot read is a gap, never a pass.
 */

import {existsSync, readFileSync, writeFileSync} from 'fs';
import {join} from 'path';

import {forgerPath, loadConfig} from '../../config';
import type {CommandRunner, Tracker} from '../../ports';
import {mergeBase} from '../merge-base';
import {projectFiles} from '../files';
import type {Gap} from '../gaps';
import {decisionsOfBranch, withoutDecided} from '../guards';
import {globToRegExp, type Finding} from '../waivers';
import {quote} from '../../tracker';
import {CI_BASELINE_PATH, baselineOf, ciBaselineGrew, classifyCi, parseCiBaseline, renderCiBaseline, shrinkCi, type CiBaseline} from './baseline';
import {CI_DEFAULTS, CI_PATH, READABLE_PROVIDER, parseCiConfig, type CiConfig} from './config';
import {readWorkflow, type Workflow} from './reader';
import {repeatFindings} from './repeats';
import {CI_OPINIONS, cacheFindings, runtimeFindings, type Observation} from './rules';
import {fileSites, isDockerfile, isInstallScript, isVersionFile, workflowSites} from './versions';

export interface CiOutput {
  findings: Finding[];
  warnings: Finding[];
  gaps: Gap[];
  unmeasured: string[];
}

interface Observed {
  observations: Observation[];
  gaps: Gap[];
  unmeasured: string[];
}

const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/;

function readConfig(projectRoot: string): CiConfig {
  const path = forgerPath(projectRoot, CI_PATH);
  return existsSync(path) ? parseCiConfig(readFileSync(path, 'utf-8')) : CI_DEFAULTS;
}

function providerOf(config: CiConfig, paths: string[]): string | null {
  if (config.provider !== 'auto') return config.provider;
  if (paths.some(p => WORKFLOW_FILE.test(p))) return READABLE_PROVIDER;
  return paths.some(p => p.startsWith('.circleci/')) ? 'circleci' : null;
}

const gap = (file: string, opinion: string, detail: string): Gap => ({file, opinion, modality: 'SHOULD', detail});

/** Why the pull request checks cannot be read, or null when they can. */
function unreadable(provider: string | null, paths: string[]): {file: string; why: string} | null {
  if (provider === null) return {file: CI_PATH, why: 'no CI configuration was found'};
  if (provider !== READABLE_PROVIDER) return {file: provider === 'circleci' ? '.circleci/config.yml' : CI_PATH, why: `the workflows of ${provider} are not read`};
  return paths.some(p => WORKFLOW_FILE.test(p)) ? null : {file: CI_PATH, why: 'no file under .github/workflows/ was found'};
}

function observe(projectRoot: string, run: CommandRunner): Observed {
  const config = readConfig(projectRoot);
  const paths = projectFiles(run).filter(p => existsSync(join(projectRoot, p)));
  const read = (p: string) => readFileSync(join(projectRoot, p), 'utf-8');
  const ignored = config.ignore.map(globToRegExp);
  const kept = paths.filter(p => !ignored.some(re => re.test(p)));

  const gaps: Gap[] = [];
  const workflows: Array<{workflow: Workflow; text: string}> = [];
  const missing = unreadable(providerOf(config, paths), paths);
  if (missing) {
    for (const opinion of CI_OPINIONS) gaps.push(gap(missing.file, opinion, missing.why));
  } else {
    for (const file of kept.filter(p => WORKFLOW_FILE.test(p))) {
      const text = read(file);
      const workflow = readWorkflow(file, text);
      if (workflow) workflows.push({workflow, text});
      else for (const opinion of CI_OPINIONS) gaps.push(gap(file, opinion, 'the workflow could not be read'));
    }
  }

  const sites = [
    ...kept.filter(p => isVersionFile(p) || isDockerfile(p) || isInstallScript(p)).flatMap(p => fileSites(p, read(p))),
    ...workflows.flatMap(w => workflowSites(w.workflow, w.text)),
  ];
  const parsed = workflows.map(w => w.workflow);
  const integration = [...new Set([loadConfig(projectRoot).base_branch, 'main', 'master', 'develop'])];
  return {
    observations: [...runtimeFindings(sites), ...cacheFindings(parsed), ...repeatFindings(parsed, integration)],
    gaps,
    unmeasured: [...new Set(gaps.map(g => g.opinion))],
  };
}

function readBaseline(projectRoot: string): CiBaseline | null {
  const path = forgerPath(projectRoot, CI_BASELINE_PATH);
  return existsSync(path) ? parseCiBaseline(readFileSync(path, 'utf-8')) : null;
}

/** The baseline at the merge-base, or null when the branch is what first adds it. */
function baselineAtBase(projectRoot: string, run: CommandRunner): CiBaseline | null {
  const mb = mergeBase(run, loadConfig(projectRoot).base_branch);
  let text = '';
  try {
    text = run(`git show ${quote(`${mb}:${CI_BASELINE_PATH}`)}`);
  } catch {
    return null;
  }
  return text.trim() === '' ? null : parseCiBaseline(text);
}

export function runCiCheck(projectRoot: string, run: CommandRunner, tracker?: Tracker): CiOutput {
  const {observations, gaps, unmeasured} = observe(projectRoot, run);
  const baseline = readBaseline(projectRoot);
  const {findings, warnings} = classifyCi(observations, baseline);
  if (baseline) {
    const before = baselineAtBase(projectRoot, run);
    if (before) findings.push(...withoutDecided(ciBaselineGrew(before, baseline), decisionsOfBranch(run, tracker)));
  }
  return {findings, warnings, gaps, unmeasured};
}

/** Writes the baseline from the current findings; refuses when one exists. */
export function writeCiBaseline(projectRoot: string, run: CommandRunner): number {
  const path = forgerPath(projectRoot, CI_BASELINE_PATH);
  if (existsSync(path)) throw new Error(`${CI_BASELINE_PATH} already exists; use "check ci --update" to drop entries that no longer hold`);
  const text = renderCiBaseline(baselineOf(observe(projectRoot, run).observations));
  writeFileSync(path, text);
  return parseCiBaseline(text).entries.length;
}

/** Drops baseline entries that no longer hold; returns how many were removed. */
export function updateCiBaseline(projectRoot: string, run: CommandRunner): number {
  const baseline = readBaseline(projectRoot);
  if (!baseline) throw new Error(`${CI_BASELINE_PATH} not found; write it first with "check ci --baseline"`);
  const {observations, unmeasured} = observe(projectRoot, run);
  // What was not read is not shown to be fixed.
  if (unmeasured.length > 0) throw new Error('the workflows could not be read, so no entry can be dropped');
  const next = shrinkCi(observations, baseline);
  writeFileSync(forgerPath(projectRoot, CI_BASELINE_PATH), renderCiBaseline(next));
  return baseline.entries.length - next.entries.length;
}
