/**
 * A PR's CI result, folded from `gh pr view --json statusCheckRollup`. The
 * engine reads it to tell a green merge from a red one, the `merge` command to
 * decide whether to merge, and the supervisor's facts to report it. Pure, apart
 * from `ciConfigured` and `viewPr`, which go through the injected runner.
 */

import type {CommandRunner} from '../ports';
import {VERIFY_STATUS_CONTEXT} from './verify-status';

/**
 * `none` means the repo has no CI configured, so the local gates are the only
 * assertion; checks not yet registered on a repo that has CI are `pending`,
 * never `none`.
 */
export type ChecksConclusion = 'success' | 'failure' | 'pending' | 'none';

export interface PrFact {
  number: number;
  state: string;
  merged: boolean;
  checks: ChecksConclusion;
  /** True when CI allows a merge: every check passed, or the repo has none. */
  checks_ok: boolean;
  /** The checks that failed, by name. */
  failing_checks: string[];
  /** The head commit the PR stands at; null when gh did not report it. */
  head: string | null;
  /** The required checks the head's rollup does not list yet; absent when none is missing. */
  missing_checks?: string[];
  /** True when the head carries a `forger/verify` status of success, which only a passing `verify` sets. */
  verify_passed?: boolean;
}

interface RollupEntry {
  __typename?: string;
  name?: string | null;
  context?: string | null;
  status?: string | null;
  conclusion?: string | null;
  state?: string | null;
  workflowName?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  detailsUrl?: string | null;
}

const PASSING = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

type EntryResult = 'passed' | 'pending' | 'failed';

/** Check runs carry `status` and `conclusion`; commit statuses carry `state`. */
function entryResult(e: RollupEntry): EntryResult {
  const isStatus = e.__typename === 'StatusContext' || (e.state != null && e.status == null);
  if (isStatus) {
    const state = (e.state ?? '').toUpperCase();
    if (state === 'SUCCESS') return 'passed';
    return state === 'PENDING' || state === 'EXPECTED' ? 'pending' : 'failed';
  }
  if ((e.status ?? '').toUpperCase() !== 'COMPLETED') return 'pending';
  return PASSING.has((e.conclusion ?? '').toUpperCase()) ? 'passed' : 'failed';
}

function entries(rollup: unknown): RollupEntry[] {
  return Array.isArray(rollup) ? (rollup as RollupEntry[]) : [];
}

/** gh writes a time it does not have as year one. */
function startedAt(e: RollupEntry): number | null {
  const at = Date.parse(e.startedAt ?? '');
  return at > 0 ? at : null;
}

/** Job names repeat across workflows, so the workflow is part of what a check is. */
function checkId(e: RollupEntry): string {
  return JSON.stringify([e.__typename, e.workflowName, e.name ?? e.context]);
}

/**
 * The rollup keeps the runs a later one superseded. Runs are ordered by start,
 * because a cancelled run can finish after its replacement.
 */
function latestRuns(rollup: unknown): RollupEntry[] {
  const all = entries(rollup);
  const latest = new Map<string, number>();
  for (const e of all) {
    const at = startedAt(e);
    if (at !== null) latest.set(checkId(e), Math.max(at, latest.get(checkId(e)) ?? at));
  }
  return all.filter(e => {
    const at = startedAt(e);
    return at === null || at === latest.get(checkId(e));
  });
}

const checkName = (e: RollupEntry): string => e.name ?? e.context ?? 'unnamed check';

function missingChecks(rollup: unknown, required: readonly string[]): string[] {
  const posted = new Set(latestRuns(rollup).map(checkName));
  return required.filter(name => !posted.has(name));
}

/**
 * Any failure wins over pending, and pending over success. A CI that posts a
 * job's status only when the job starts leaves gaps where every posted check
 * passed, so a `required` check not posted yet reads as pending.
 */
export function checksConclusion(rollup: unknown, ciConfigured: boolean, required: readonly string[] = []): ChecksConclusion {
  const all = latestRuns(rollup);
  if (all.length === 0) return ciConfigured || required.length > 0 ? 'pending' : 'none';
  const results = all.map(entryResult);
  if (results.includes('failed')) return 'failure';
  return results.includes('pending') || missingChecks(rollup, required).length > 0 ? 'pending' : 'success';
}

/** Every check on the rollup with its outcome, by name. */
export function namedChecks(rollup: unknown): {name: string; result: EntryResult}[] {
  return latestRuns(rollup).map(e => ({name: checkName(e), result: entryResult(e)}));
}

/** The names whose every run concluded in success: a skipped or neutral check passes a merge but ran nothing. */
export function successfulChecks(rollup: unknown): Set<string> {
  const names = new Map<string, boolean>();
  for (const e of latestRuns(rollup)) {
    const name = checkName(e);
    const succeeded = entryResult(e) === 'passed' && (e.conclusion ?? e.state ?? '').toUpperCase() === 'SUCCESS';
    names.set(name, succeeded && (names.get(name) ?? true));
  }
  return new Set([...names].filter(([, succeeded]) => succeeded).map(([name]) => name));
}

export function failingChecks(rollup: unknown): string[] {
  return latestRuns(rollup)
    .filter(e => entryResult(e) === 'failed')
    .map(checkName);
}

/** The failing checks with the Actions run and job of each; null for another CI. */
export function failingJobs(rollup: unknown): {name: string; run: string | null; job: string | null}[] {
  return latestRuns(rollup)
    .filter(e => entryResult(e) === 'failed')
    .map(e => {
      const ids = /\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(e.detailsUrl ?? '');
      return {name: checkName(e), run: ids?.[1] ?? null, job: ids?.[2] ?? null};
    });
}

/** The checks whose latest run was cancelled, with the Actions run that held each; null for another CI. */
export function cancelledChecks(rollup: unknown): {name: string; run: string | null}[] {
  return latestRuns(rollup)
    .filter(e => (e.conclusion ?? '').toUpperCase() === 'CANCELLED')
    .map(e => ({name: checkName(e), run: /\/actions\/runs\/(\d+)/.exec(e.detailsUrl ?? '')?.[1] ?? null}));
}

/** When the last check finished, in ms; null when none carries a time. A status context has no end, so its start stands for it. */
export function greenSince(rollup: unknown): number | null {
  const times = latestRuns(rollup).map(e => Date.parse(e.completedAt ?? e.startedAt ?? '')).filter(t => t > 0);
  return times.length === 0 ? null : Math.max(...times);
}

/** The rollup lists the statuses of the PR head only, so a pass for an earlier head never shows here. */
export function verifyStatusPassed(rollup: unknown): boolean {
  return entries(rollup).some(e => e.context === VERIFY_STATUS_CONTEXT && entryResult(e) === 'passed');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function parsePr(prJson: string, ciConfigured = false, required: readonly string[] = []): PrFact | null {
  const p = parseJson(prJson) as {number?: number; state?: string; mergedAt?: string | null; statusCheckRollup?: unknown; headRefOid?: string} | null;
  if (!p || typeof p.number !== 'number' || typeof p.state !== 'string') return null;
  const checks = checksConclusion(p.statusCheckRollup, ciConfigured, required);
  const missing = missingChecks(p.statusCheckRollup, required);
  return {
    number: p.number,
    state: p.state,
    merged: p.state === 'MERGED' || Boolean(p.mergedAt),
    checks,
    checks_ok: checks === 'success' || checks === 'none',
    failing_checks: failingChecks(p.statusCheckRollup),
    head: typeof p.headRefOid === 'string' && p.headRefOid !== '' ? p.headRefOid : null,
    ...(missing.length > 0 ? {missing_checks: missing} : {}),
    ...(verifyStatusPassed(p.statusCheckRollup) ? {verify_passed: true} : {}),
  };
}

export const PR_FIELDS = 'number,state,mergedAt,statusCheckRollup,headRefOid';

/** HEAD too: the PR that adds a repo's first workflow has CI before its base does. */
export function ciConfigured(run: CommandRunner, baseBranch: string): boolean {
  return [`origin/${baseBranch}`, 'HEAD'].some(ref => run(`git ls-tree -r --name-only ${ref} -- .github/workflows`).trim() !== '');
}

/** A PR by number or branch name; null when gh cannot read it. */
export function viewPr(run: CommandRunner, ref: number | string, ci: boolean, required: readonly string[] = []): PrFact | null {
  return parsePr(run(`gh pr view ${ref} --json ${PR_FIELDS}`), ci, required);
}
