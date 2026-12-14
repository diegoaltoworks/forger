/**
 * The I/O half of `check safety`: finds the branch's merge-base with the base
 * branch, reads the diff and the untracked files, and hands them to the pure
 * checks. A missing config or an unresolvable base is an error, never a pass.
 * The working tree counts, so the check is useful before the commit as well as
 * in CI.
 */

import {existsSync, readFileSync} from 'fs';
import {join} from 'path';

import {loadConfig} from '../../config';
import {parseNameStatus} from '../decisions';
import type {CommandRunner, Tracker} from '../../ports';
import {checkDependencyMerge} from './dependency-merge-check';
import {checkThreatNote} from './threat-note';
import {checkLockfiles, lockfilesIn, type LockfileReason} from './lockfile';
import {SAFETY_PATH, auditGaps, auditShellCommand, checkDataForward, checkSecrets, isEnvFile, parseAddedLines, judgeAudit, parseSafetyConfig, type AddedLine, type SafetyConfig} from './safety';
import type {Gap} from '../gaps';
import type {Finding} from '../waivers';
import {forgerPath} from '../../config';

function mergeBase(run: CommandRunner, base: string): string {
  for (const ref of [base, `origin/${base}`]) {
    const sha = run(`git merge-base ${ref} HEAD`);
    if (sha !== '') return sha;
  }
  throw new Error(`Cannot find a merge-base with ${base}; fetch the base branch first`);
}

function loadSafetyConfig(projectRoot: string): SafetyConfig {
  const configPath = forgerPath(projectRoot, SAFETY_PATH);
  if (!existsSync(configPath)) throw new Error(`${SAFETY_PATH} not found; the safety pack's config is required`);
  return parseSafetyConfig(readFileSync(configPath, 'utf-8'));
}

/** CI checks out a pull request detached and may hold no token, so its event stands in for git and the forge. */
export type CiEnv = Record<string, string | undefined>;

function eventBody(env: CiEnv): string {
  if (!env.GITHUB_EVENT_PATH) return '';
  try {
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf-8')) as {pull_request?: {body?: string | null}};
    return event.pull_request?.body ?? '';
  } catch {
    return '';
  }
}

function branchName(run: CommandRunner, env: CiEnv): string {
  const head = run('git rev-parse --abbrev-ref HEAD').trim();
  return head === 'HEAD' ? (env.GITHUB_HEAD_REF ?? '') : head;
}

/** The forge's body first: the event's is the one from before any later edit. */
function pullRequestBody(run: CommandRunner, env: CiEnv): string {
  const branch = branchName(run, env);
  const body = branch === '' ? '' : run(`gh pr view '${branch.replace(/'/g, "'\\''")}' --json body --jq .body 2>/dev/null`);
  return body || eventBody(env);
}

function lockfileReason(run: CommandRunner, tracker: Tracker | undefined, env: CiEnv): LockfileReason {
  const branch = branchName(run, env);
  const issue = /^feat\/issue-(\d+)/.exec(branch)?.[1];
  let labels: string[] = [];
  try {
    if (issue && tracker) labels = tracker.labels(Number(issue));
  } catch {
    // An unread ticket excuses nothing.
  }
  return {labels, body: pullRequestBody(run, env)};
}

export interface SafetyOutput {
  findings: Finding[];
  warnings: Finding[];
  gaps: Gap[];
}

/** `tracker` is where the branch's ticket labels are read; `gaps` name what could not be measured: no audit command is a gap, not a pass. */
export function runSafetyCheckOutput(projectRoot: string, run: CommandRunner, tracker?: Tracker, env: CiEnv = process.env): SafetyOutput {
  const config = loadSafetyConfig(projectRoot);
  const mb = mergeBase(run, loadConfig(projectRoot).base_branch);

  const all = parseNameStatus(run(`git diff --name-status --no-renames ${mb}`));
  const changes = all.filter(c => c.status !== 'deleted');
  const untracked = run('git ls-files --others --exclude-standard').split('\n').filter(p => p !== '' && existsSync(join(projectRoot, p)));
  const paths = [...new Set([...changes.map(c => c.path), ...untracked])];

  const added: AddedLine[] = parseAddedLines(run(`git diff -U0 --no-color --no-renames ${mb}`));
  for (const path of untracked) {
    const text = readFileSync(join(projectRoot, path), 'utf-8');
    for (const [i, line] of text.split('\n').entries()) added.push({file: path, line: i + 1, text: line});
  }
  const audit = config.audit_command === undefined ? [] : judgeAudit(run(auditShellCommand(config.audit_command)), config.audit_command);
  const lockfiles = lockfilesIn([...new Set([...all.map(c => c.path), ...untracked])]);
  const drift = lockfiles.length === 0 ? [] : checkLockfiles(lockfiles, lockfileReason(run, tracker, env));
  const sensitive = config.sensitive_paths ?? [];
  const threats = sensitive.length === 0 ? [] : checkThreatNote(paths, sensitive, pullRequestBody(run, env));
  const fails = config.lockfile_change === 'fail';
  return {
    findings: [...checkSecrets(added, paths.filter(isEnvFile)), ...checkDataForward(paths, config), ...audit, ...threats, ...checkDependencyMerge(projectRoot), ...(fails ? drift : [])],
    warnings: fails ? [] : drift,
    gaps: auditGaps(config),
  };
}
