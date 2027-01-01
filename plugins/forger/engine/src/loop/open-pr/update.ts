/**
 * Brings a pull request's branch up to date with its base by merging the base
 * into it on the code host, then waits for the checks of the new head. The
 * branch is never rebased or pushed from here.
 */

import type {CapturingRunner, CommandRunner} from '../../ports';
import type {ChecksConclusion, PrFact} from '../pr-checks';

export type BranchUpdate =
  /** `from` is the head the update replaced. */
  {updated: true; from: string} | {updated: false; reason: string};

function mergeability(run: CommandRunner, pr: number): string {
  return run(`gh pr view ${pr} --json mergeable --jq .mergeable`).trim();
}

/**
 * Behind is counted by comparing the two, because the code host's merge state
 * reports it only where branch protection demands an up-to-date branch, and
 * hides it behind any other block. An unread answer counts as neither.
 */
export function behindState(run: CommandRunner, pr: Pick<PrFact, 'number' | 'head'>, baseBranch: string): {behind: boolean; conflicting: boolean} {
  const count = pr.head ? Number(run(`gh api "repos/{owner}/{repo}/compare/${baseBranch}...${pr.head}" --jq .behind_by`).trim()) : 0;
  return {behind: count > 0, conflicting: mergeability(run, pr.number) === 'CONFLICTING'};
}

export function updateBranch(run: CommandRunner, capture: CapturingRunner, pr: number, baseBranch: string): BranchUpdate {
  const from = run(`gh pr view ${pr} --json headRefOid --jq .headRefOid`).trim();
  if (from === '') return {updated: false, reason: 'its branch could not be updated: the head could not be read'};
  const done = capture(`gh pr update-branch ${pr}`);
  if (done.exitCode === 0) return {updated: true, from};
  // The code host works out a conflict lazily, so it can be unknown until an update has been tried.
  if (mergeability(run, pr) === 'CONFLICTING') return {updated: false, reason: 'it conflicts with the base branch'};
  const said = done.stderr.trim() || done.stdout.trim() || `exit ${done.exitCode}`;
  return {updated: false, reason: `its branch could not be updated from ${baseBranch}: ${said}`};
}

export interface HeadChecks {
  checks: ChecksConclusion;
  failing_checks: string[];
  /** The head that replaced the old one; absent when it was not seen. */
  head?: string;
}

export interface WaitOptions {
  timeoutMs: number;
  pollMs?: number;
  sleep?: ((ms: number) => Promise<void>) | undefined;
}

/** `pending` at the limit also covers a head that never moved: the old head's checks say nothing about the update. */
export async function waitForNewHead(read: () => PrFact | null, from: string, opts: WaitOptions): Promise<HeadChecks> {
  const pollMs = opts.pollMs ?? 10_000;
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
  for (let waited = 0; ; waited += pollMs) {
    const pr = read();
    if (pr?.head && pr.head !== from && pr.checks !== 'pending') return {checks: pr.checks, failing_checks: pr.failing_checks, head: pr.head};
    if (waited >= opts.timeoutMs) return {checks: 'pending', failing_checks: [], ...(pr?.head && pr.head !== from ? {head: pr.head} : {})};
    await sleep(pollMs);
  }
}
