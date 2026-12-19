/**
 * `safety.dependency-merge`: a project with a dependency bot has the workflow that merges its green pull requests,
 * and the workflow waits for every workflow that runs on pull requests. Without it the bot's pull requests wait
 * for a person, because the base branch requires a `forger/verify` only the engine or this workflow posts.
 */

import {existsSync, readFileSync} from 'fs';
import {join} from 'path';

import {loadConfig} from '../../config';
import {DEPENDENCY_MERGE_OPINION, DEPENDENCY_MERGE_PATH, botLogins, listedWorkflows, pullRequestWorkflows} from '../../dependency-merge';
import {onGithubTracker} from '../../tracker';
import type {Finding} from '../waivers';

const RULE = 'dependency-merge-workflow';

export function checkDependencyMerge(projectRoot: string): Finding[] {
  if (!onGithubTracker(loadConfig(projectRoot)) || botLogins(projectRoot).length === 0) return [];
  const needed = pullRequestWorkflows(projectRoot);
  if (needed.length === 0) return [];
  const file = join(projectRoot, DEPENDENCY_MERGE_PATH);
  const finding = (detail: string): Finding => ({file: DEPENDENCY_MERGE_PATH, line: 1, rule: RULE, opinion: DEPENDENCY_MERGE_OPINION, detail});
  if (!existsSync(file)) return [finding(`a dependency bot is configured but ${DEPENDENCY_MERGE_PATH} does not exist; run setup to write it, or waive ${DEPENDENCY_MERGE_OPINION}`)];
  const listed = new Set(listedWorkflows(readFileSync(file, 'utf-8')));
  return needed.filter(name => !listed.has(name)).map(name => finding(`${DEPENDENCY_MERGE_PATH} does not wait for the workflow "${name}", which runs on pull requests; add it to workflow_run.workflows`));
}
