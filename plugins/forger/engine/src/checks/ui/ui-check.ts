/**
 * The I/O half of `check ui`: reads the ui config, the branch's changes
 * against its merge-base and the UI files' contents. A missing config or unresolvable base is an error,
 * never a pass.
 */

import {existsSync, readFileSync} from 'fs';
import {join} from 'path';

import {forgerPath, loadConfig} from '../../config';
import type {CommandRunner} from '../../ports';
import {parseNameStatus} from '../decisions';
import {mergeBase} from '../merge-base';
import type {Gap} from '../gaps';
import {globToRegExp, type Finding} from '../waivers';
import {loadUiConfig} from './a11y-check';
import {UI_PATH, type UiConfig} from '../../ui';
import {runBaselineCheck} from './baseline-check';
import {checkDirection, DIRECTION_OPINION, parseDirection, type DirectionReport} from './direction';
import {checkTokens, tokenScanTargets} from './tokens';
import {checkUiEvidence, narrowestViewportGaps} from './ui';

function prBody(run: CommandRunner): string {
  try {
    return run('gh pr view --json body --jq .body');
  } catch {
    return '';
  }
}

function trackedFiles(run: CommandRunner): string[] {
  const listed = [...run('git ls-files').split('\n'), ...run('git ls-files --others --exclude-standard').split('\n')];
  return [...new Set(listed.filter(p => p !== ''))];
}

/** The listed files that can be read, with their contents. */
function readAll(projectRoot: string, paths: string[]): Array<{path: string; content: string}> {
  return paths.flatMap(path => {
    try {
      return [{path, content: readFileSync(join(projectRoot, path), 'utf-8')}];
    } catch {
      return [];
    }
  });
}

/** `ui.direction` over the file `direction` names; a named file that is not there is a gap. */
function runDirectionCheck(projectRoot: string, run: CommandRunner, config: UiConfig): DirectionReport {
  const path = config.direction;
  if (path === undefined) return {findings: [], gaps: []};
  const [file] = readAll(projectRoot, [path]);
  if (!file) return {findings: [], gaps: [{file: path, opinion: DIRECTION_OPINION, modality: 'SHOULD', detail: `"direction" names ${path}, which cannot be read`}]};
  const tokens = config.tokens.map(globToRegExp);
  return checkDirection(file, readAll(projectRoot, trackedFiles(run).filter(p => tokens.some(re => re.test(p)))));
}

/** The direction file a worker is told to read, with its sections; null when there is none. */
export function designDirection(projectRoot: string): {path: string; headings: string[]} | null {
  if (!existsSync(forgerPath(projectRoot, UI_PATH))) return null;
  const path = loadUiConfig(projectRoot).direction;
  const [file] = path === undefined ? [] : readAll(projectRoot, [path]);
  if (!file) return null;
  try {
    return {path: file.path, headings: parseDirection(file.content).headings};
  } catch {
    return {path: file.path, headings: []};
  }
}

export function runUiCheck(projectRoot: string, run: CommandRunner): Finding[] {
  const config = loadUiConfig(projectRoot);
  const mb = mergeBase(run, loadConfig(projectRoot).base_branch);
  const changes = parseNameStatus(run(`git diff --name-status --no-renames ${mb}`));
  for (const p of run('git ls-files --others --exclude-standard').split('\n')) {
    if (p !== '' && !changes.some(c => c.path === p)) changes.push({path: p, status: 'added'});
  }
  const sources = readAll(projectRoot, tokenScanTargets(trackedFiles(run), config));
  return [...checkUiEvidence(changes, config, config.screenshots_branch === undefined ? '' : prBody(run)), ...checkTokens(sources), ...runDirectionCheck(projectRoot, run, config).findings, ...runBaselineCheck(projectRoot, config)];
}

/** `runUiCheck` with what it could not measure: the gaps are warnings, not failures. */
export function runUiCheckOutput(projectRoot: string, run: CommandRunner): {findings: Finding[]; gaps: Gap[]} {
  const config = loadUiConfig(projectRoot);
  return {findings: runUiCheck(projectRoot, run), gaps: [...narrowestViewportGaps(config), ...runDirectionCheck(projectRoot, run, config).gaps]};
}
