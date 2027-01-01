/**
 * Gathers the git facts a run's outcome is decided from. A snapshot is taken
 * before the worker starts and compared after it ends:
 *
 * - merged: the PR for the worker's branch reads MERGED. Squash merges rewrite
 *   the SHA, so a squashed branch's commits never appear on base and only the
 *   PR can tie that merge to the run. Without a readable PR state, a commit
 *   the run made is on the remote base. Base moving is never evidence: other
 *   workers, the owner and releases move it too.
 * - branch: read from the reflog entries written during the run, because a
 *   worker that merged usually deletes its branch and returns to base, leaving
 *   no other local trace of which ticket it took.
 *   When the PR cannot be read by branch (the branch was deleted, the call
 *   failed), the tracker's closing PR for the ticket is asked before ancestry.
 * - pushed: the branch exists on the remote.
 * - pr: the branch's PR and its CI result, so a merge made on red checks is
 *   told from a green one.
 *
 * The parsers are pure; the git calls go through the injectable CommandRunner.
 */

import type {CommandRunner, Tracker} from '../ports';
import {quote} from '../tracker';
import {issueNumber} from './decline';
import {ciConfigured, viewPr, type PrFact} from './pr-checks';

/** The merged pull request that closed a ticket, per the tracker; null when none, or when the tracker cannot say. */
export type ClosingPr = (ticket: string) => number | null;

/** Asks the tracker for a ticket's merged closing PR; an unreadable tracker answers null, so ancestry stays the fallback. */
export function closingPrOf(tracker: Tracker): ClosingPr {
  return ticket => {
    const issue = issueNumber(ticket);
    if (issue === null) return null;
    try {
      return tracker.ticketFacts([issue]).get(issue)?.mergedPr ?? null;
    } catch {
      return null;
    }
  };
}

export interface RunSnapshot {
  baseSha: string;
  reflogLength: number;
}

export interface GitRunFacts {
  merged: boolean;
  branch: string | null;
  pushed: boolean;
  pr: PrFact | null;
}

function lines(out: string): string[] {
  return out === '' ? [] : out.split('\n');
}

function remoteBase(run: CommandRunner, baseBranch: string): string {
  run(`git fetch --quiet origin ${quote(baseBranch)}`);
  return run(`git rev-parse ${quote(`origin/${baseBranch}`)}`);
}

export function takeSnapshot(run: CommandRunner, baseBranch: string): RunSnapshot {
  return {
    baseSha: remoteBase(run, baseBranch),
    reflogLength: lines(run('git reflog --format=%gs')).length,
  };
}

/**
 * The last branch other than base that HEAD moved to, from reflog subjects
 * newest first. Null when the run never left base.
 */
export function branchFromReflog(subjects: string[], baseBranch: string): string | null {
  for (const s of subjects) {
    const m = s.match(/^checkout: moving from \S+ to (\S+)$/);
    const name = m?.[1];
    if (name !== undefined && name !== baseBranch && !/^[0-9a-f]{7,40}$/.test(name)) return name;
  }
  return null;
}

/** The ticket id a branch names: `feat/<ticket>` -> `<ticket>`. */
export function ticketFromBranch(branch: string | null): string | null {
  if (!branch) return null;
  const id = branch.slice(branch.lastIndexOf('/') + 1);
  return id === '' ? null : id;
}

/** A known PR state is the authority; anything else falls back to the run's own commits. */
export function mergedFrom(prState: string, ownOnBase: boolean): boolean {
  if (prState === 'MERGED') return true;
  if (prState === 'OPEN' || prState === 'CLOSED') return false;
  return ownOnBase;
}

/**
 * The commits made here, from `<sha> <subject>` reflog lines. A checkout, pull,
 * reset or fast-forward only points at commits that may be anyone's. A rebase
 * that ends on the commit it was rebased onto carried nothing of its own.
 */
export function commitsMade(reflog: string[]): string[] {
  return reflog.flatMap(line => {
    const m = line.match(/^(\S+) (.*)$/);
    if (!m) return [];
    const [, sha = '', subject = ''] = m;
    const rebased = subject.match(/\(finish\): .* onto (\S+)$/);
    const made = /^(commit|cherry-pick)\b/.test(subject) || (rebased !== null && rebased[1] !== sha);
    return made ? [sha] : [];
  });
}

function ownCommitOnBase(run: CommandRunner, base: string, before: RunSnapshot): boolean {
  const all = lines(run('git reflog --format="%H %gs"'));
  const fresh = all.slice(0, Math.max(0, all.length - before.reflogLength));
  return base !== '' && commitsMade(fresh).some(sha => run(`git merge-base --is-ancestor ${quote(sha)} ${quote(base)} && echo yes`) === 'yes');
}

function branchOfRun(run: CommandRunner, baseBranch: string, before: RunSnapshot): string | null {
  const all = lines(run('git reflog --format=%gs'));
  const fresh = all.slice(0, Math.max(0, all.length - before.reflogLength));
  const current = run('git branch --show-current');
  return (
    branchFromReflog(fresh, baseBranch) ??
    (current !== '' && current !== baseBranch ? current : null)
  );
}

/** The PR the tracker says merged and closed the ticket; its word on the merge stands over a view that is late. */
function closingFact(run: CommandRunner, ticket: string, ci: boolean, closingPr: ClosingPr): PrFact | null {
  const number = closingPr(ticket);
  if (number === null) return null;
  const seen = viewPr(run, number, ci) ?? {number, checks: 'pending', checks_ok: false, failing_checks: [], head: null};
  return {...seen, state: 'MERGED', merged: true};
}

/** `knownBranch` is the run's branch when no reflog can say it: the main checkout's reflog says nothing of a worktree's run. */
export function gatherFacts(
  run: CommandRunner,
  baseBranch: string,
  before: RunSnapshot,
  knownBranch?: string,
  closingPr?: ClosingPr
): GitRunFacts {
  const after = remoteBase(run, baseBranch);
  const branch = knownBranch ?? branchOfRun(run, baseBranch, before);

  const pushed = branch !== null && run(`git ls-remote --heads origin ${quote(branch)}`) !== '';

  const ci = branch ? ciConfigured(run, baseBranch) : false;
  let pr = branch ? viewPr(run, branch, ci) : null;
  const ticket = ticketFromBranch(branch);
  if (pr === null && ticket !== null && closingPr) pr = closingFact(run, ticket, ci, closingPr);
  // A known branch means the reflog at hand is not the run's, so its commits are not either.
  const own = knownBranch === undefined && ownCommitOnBase(run, after, before);

  return {merged: mergedFrom(pr?.state ?? '', own), branch, pushed, pr};
}

/**
 * One more look at a ticket the backlog reads completed though no merge was seen: the facts may have been read before
 * the merge landed. `gather` fetches and reads them again; then the tracker is asked what closed the ticket, even when
 * the branch's PR still reads open.
 */
export function lookAgain(run: CommandRunner, baseBranch: string, ticket: string, closingPr: ClosingPr, gather: () => GitRunFacts): GitRunFacts {
  const facts = gather();
  if (facts.merged) return facts;
  const pr = closingFact(run, ticket, ciConfigured(run, baseBranch), closingPr);
  return pr === null ? facts : {...facts, merged: true, pr};
}

const MERGE_LOOKS = 3;
const MERGE_LOOK_PAUSE_MS = 10_000;

/** Repeats `look` until it sees the merge; the code host can close a ticket some seconds before it shows its PR as merged. */
export async function awaitMerge(look: () => GitRunFacts, sleep: (ms: number) => Promise<void>): Promise<GitRunFacts> {
  let facts = look();
  for (let n = 1; n < MERGE_LOOKS && !facts.merged; n++) {
    await sleep(MERGE_LOOK_PAUSE_MS);
    facts = look();
  }
  return facts;
}
