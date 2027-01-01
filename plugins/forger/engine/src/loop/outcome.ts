/**
 * The outcome of one worker run, decided from facts about the repo rather than
 * from the worker's exit code or its own completion claim. A run that merged
 * and then timed out did its job; a run that claimed completion and merged
 * nothing did not. Pure: the engine gathers the facts (see run-facts.ts) and
 * applies the decision.
 */

import type {Claim} from './claim';
import type {Decision} from './verdict';
import type {TerminalEventKind} from './events';
import type {PrFact} from './pr-checks';
import type {AutomationStatus} from './state';
import {conflictHalt, type Conflict} from './conflict';
import {ciNotStartedReason} from './ci-start/refused';
import {waitingForVerify, type Finish, type FixRound} from './open-pr';

export interface RunFacts {
  /** The run's own work is on the base branch: its PR merged, or its commits are there. */
  merged: boolean;
  /** The merge seen was already on the base branch when the run started, so it is not this run's. */
  mergedBefore?: boolean;
  /** The branch the worker took exists on the remote. */
  pushed: boolean;
  /** The branch the worker took, from git; null if it never left base. */
  branch: string | null;
  /** The ticket the run is held to: the worker's, else the engine's pick. */
  ticket: string | null;
  /** The ticket the engine handed the worker; null when it had none. */
  enginePick: string | null;
  /** The ticket a decline record names; null when the worker declined nothing. */
  declined: string | null;
  /** What the worker's own completion signal said, if anything. */
  claim: Claim['claim'];
  stopReason: string | null;
  /** The worker's stop says its deadline was near, and nothing else. */
  deadlineStop?: boolean;
  exitCode: number;
  /** The model the worker was started with; null or absent when not known. */
  model?: string | null;
  /** The harness's own error read from the worker's output; null or absent when it printed none. */
  harnessError?: string | null;
  signal: string | null;
  timedOut: boolean;
  timeoutMinutes: number;
  baseBranch: string;
  /** The ticket reads `completed` in the backlog. */
  backlogCompleted: boolean;
  /** Why the local checkout is not a clean, pushed base; null if it is. */
  unclean: string | null;
  /** The platform failed the run (login, billing, network); null if it did not. */
  infraError: string | null;
  /**
   * Files still in conflict with the base branch after the worker's one
   * attempt to rebase (ADR 0011); null when it rebased clean or ran alone.
   */
  conflict: string[] | null;
  /** The worker's PR and its CI result; null when there is none to read. */
  pr: PrFact | null;
  /** The decision recorded for the PR's head commit; null when there is no record for it. */
  verdict: Decision | null;
  /** The ticket says the owner merges it (see owner-review.ts). */
  ownerReviews?: boolean;
  /**
   * The PR an earlier run handed to the owner, read for a run that left no PR
   * of its own, with the verdict for its head. Null or absent when there is none.
   */
  handedOver?: {pr: PrFact; verdict: Decision | null} | null;
  /** The worker's complete conflict block, when it stopped on one. */
  conflictStop?: Conflict | null;
  /** Why the loop halts: the run's `verify` or `merge` was refused for a changed engine. Null or absent when it was not. */
  engineChanged?: string | null;
  /** The run's open PR whose jobs GitHub never started. Null or absent when there is none. */
  ciNotStarted?: number | null;
}

export interface Outcome {
  status: AutomationStatus;
  /** success resets the failure counter; neutral leaves it alone. */
  result: 'success' | 'failure' | 'neutral';
  /** A merge happened: the only thing that counts as progress. */
  merged: boolean;
  error: string | null;
  warning: string | null;
  halt: string | null;
  /** The merged PR the owner had approved ahead of time. */
  approvedPr?: number;
  /** The PR left open for the owner; set with the `owner-review` status. */
  ownerReviewPr?: number;
  /** The open PR the engine's next pick verifies and merges; absent for a ticket the owner merges. */
  waitingPr?: {number: number; head: string | null};
  /** The PR was already with the owner before this run, so the run is no progress and no new hand-over. */
  alreadyWithOwner?: boolean;
  /** The terminal event the halt is recorded as; the runner's default when absent. */
  haltKind?: TerminalEventKind;
  /** The conflict the halt reports; the iteration posts it on the issue. */
  conflictStop?: Conflict;
  /** Why the ticket is set aside: a stop for one ticket, which does not end the loop (ADR 0020). */
  setAside?: string;
  /** The PR whose jobs GitHub never started, when that is why the ticket is set aside. */
  ciNotStartedPr?: number;
  /** The engine refused the pull request and a later run fixes it. */
  fixRound?: {reason: string; head: string | null};
  /** The run left uncommitted work, which the engine committed to the ticket's branch. */
  keptWork?: boolean;
}

/**
 * Why a merge counts as red: read after the run, the merged PR's checks failed
 * or are still running, so it merged before CI had passed. Null for a green
 * merge, or when there is no PR to read.
 */
function redMerge(pr: PrFact | null, baseBranch: string): string | null {
  if (!pr || pr.checks_ok) return null;
  const why =
    pr.checks === 'failure'
      ? `failing check${pr.failing_checks.length === 1 ? '' : 's'}: ${pr.failing_checks.join(', ') || 'unnamed'}`
      : 'checks still pending';
  return `PR #${pr.number} merged into ${baseBranch} with ${why}. ${baseBranch} may be red; fix it before more work lands.`;
}

/**
 * Why a merge counts as unverified: the PR merged without a passing verdict
 * recorded for its head commit (ADR 0010). Null when it passed, or when there
 * is no PR to read.
 */
function unverifiedMerge(pr: PrFact | null, verdict: Decision | null, baseBranch: string): string | null {
  if (!pr || verdict === 'pass') return null;
  const why = verdict === null ? 'no verdict recorded for its head' : `a ${verdict} verdict for its head`;
  return `PR #${pr.number} merged into ${baseBranch} with ${why}. Nothing independent checked it; review what landed before more work does.`;
}

const ERROR_LIMIT = 200;

/** The first line of a harness's error, cut to a length a log line can hold; null when it said nothing. */
function oneLine(text: string | null | undefined): string | null {
  const line = (text ?? '').split('\n').map(l => l.trim()).find(l => l !== '');
  if (!line) return null;
  return line.length > ERROR_LIMIT ? `${line.slice(0, ERROR_LIMIT)}...` : line;
}

function timeoutText(f: RunFacts): string {
  const by = f.signal ? `, ended by ${f.signal}` : '';
  return `Timeout after ${f.timeoutMinutes} minutes${by}`;
}

function divergence(f: RunFacts): string {
  const where = f.branch
    ? ` ${f.branch} is ${f.pushed ? 'pushed' : 'not pushed'}.`
    : '';
  return (
    `"${f.ticket}" reads completed in the backlog but nothing merged into ${f.baseBranch}.${where} ` +
    `The work is most likely finished on its branch and was cut off before it ` +
    `could be merged - recover it rather than re-running the ticket.`
  );
}

/** A run that built a ticket other than the engine's pick. */
function offPick(f: RunFacts): boolean {
  return f.enginePick !== null && f.ticket !== null && f.ticket !== f.enginePick;
}

/** An open PR with nothing left for a worker to do: its checks allow a merge and its head is verified. */
function awaitsOwner(pr: PrFact | null, verdict: Decision | null): pr is PrFact {
  return pr !== null && pr.state === 'OPEN' && pr.checks_ok && verdict === 'pass';
}

export function decideOutcome(f: RunFacts): Outcome {
  // Nothing of this run's merged: not progress, so the stall limit ends a pick that keeps coming back.
  if (f.merged && f.mergedBefore) {
    const warning = `"${f.ticket}" was already merged into ${f.baseBranch} before this run started`;
    return {status: 'already-merged', result: 'neutral', merged: false, error: null, warning, halt: null};
  }

  const red = f.merged ? redMerge(f.pr, f.baseBranch) : null;
  if (red) {
    return {status: 'merged-red', result: 'failure', merged: true, error: red, warning: null, halt: red, haltKind: 'merged_red'};
  }

  const unverified = f.merged ? unverifiedMerge(f.pr, f.verdict, f.baseBranch) : null;
  if (unverified) {
    return {status: 'unverified', result: 'failure', merged: true, error: unverified, warning: null, halt: unverified, haltKind: 'unverified'};
  }

  // The cause is the engine's checkout, not the ticket: halt, count nothing, set
  // nothing aside, and let a decline the worker recorded fall away.
  if (!f.merged && f.engineChanged) {
    return {status: 'error', result: 'neutral', merged: false, error: f.engineChanged, warning: null, halt: f.engineChanged};
  }

  // The pick is the contract: work on another ticket is real but is never the
  // pick's completion, even when its own PR merged. The decline record is
  // still honoured, so the pick leaves the queue either way.
  if (offPick(f)) {
    const declinedNote =
      f.declined === f.enginePick ? ` The pick "${f.enginePick}" was declined on the record.` : '';
    return {
      status: 'off-pick',
      result: 'failure',
      merged: f.merged,
      error: `Built "${f.ticket}" but the engine picked "${f.enginePick}".${declinedNote}`,
      warning: null,
      halt: null,
    };
  }

  // The worker did all it could: gates green, verdict passing, PR open. The
  // merge is the owner's, so the loop goes on to the next ticket.
  if (!f.merged && f.ownerReviews && awaitsOwner(f.pr, f.verdict)) {
    return {
      status: 'owner-review',
      result: 'neutral',
      merged: false,
      error: null,
      warning: `PR #${f.pr.number} for "${f.ticket}" is open for the owner to merge`,
      halt: null,
      ownerReviewPr: f.pr.number,
    };
  }

  if (f.merged) {
    const notes: string[] = [];
    if (f.timedOut) notes.push('merged, then timed out');
    if (f.unclean) notes.push(f.unclean);
    // The merge is the fact; a stop claim beside it is a contradiction to
    // report, not a reason to end the loop and the healthy workers in it.
    if (f.claim === 'stop') notes.push(`claimed stop but merged into ${f.baseBranch}: ${f.stopReason}`);
    return {
      status: 'completed',
      result: 'success',
      merged: true,
      error: null,
      warning: notes.length > 0 ? notes.join('; ') : null,
      halt: null,
    };
  }

  const failure = (status: AutomationStatus, error: string): Outcome => ({
    status,
    result: 'failure',
    merged: false,
    error,
    warning: null,
    halt: null,
  });

  // Not the worker's fault, so it neither counts as a failure nor a verdict on
  // the ticket: stop once, say why, and let a human fix the platform.
  if (f.infraError) {
    return {
      status: 'error',
      result: 'neutral',
      merged: false,
      error: f.infraError,
      warning: null,
      halt: f.infraError,
    };
  }

  // A decline for the pick is the sanctioned exit from it, whatever branch it
  // leaves behind: a worktree is on the ticket's branch before the worker
  // starts. It must come before the stop claim the worker ends a decline with.
  if (f.declined !== null && f.declined === f.enginePick) {
    const why = `Declined "${f.declined}" on the record`;
    return {status: 'declined', result: 'neutral', merged: false, error: why, warning: null, halt: null};
  }

  if (f.declined !== null && f.declined !== f.enginePick && f.branch === null) {
    return failure(
      'failed',
      `Declined "${f.declined}" but the engine picked "${f.enginePick ?? 'none'}"; the record is not for this run's pick`
    );
  }

  if (f.conflict) {
    const files = f.conflict.length > 0 ? `: ${f.conflict.join(', ')}` : '';
    return failure(
      'conflict',
      `"${f.ticket}" still conflicts with ${f.baseBranch} after one attempt to rebase${files}; the branch is dropped and the ticket stays open for a serial run`
    );
  }

  if (f.backlogCompleted && f.ticket) {
    const reason = divergence(f);
    return {...failure('failed', reason), halt: reason};
  }

  // The pick slipped through to a ticket that waits for the owner, and the
  // worker rightly did nothing: the run says nothing against the ticket.
  if (f.ownerReviews && f.handedOver && awaitsOwner(f.handedOver.pr, f.handedOver.verdict)) {
    return {
      status: 'owner-review',
      result: 'neutral',
      merged: false,
      error: null,
      warning: `"${f.ticket}" was picked again while PR #${f.handedOver.pr.number} is open for the owner to merge`,
      halt: null,
      ownerReviewPr: f.handedOver.pr.number,
      alreadyWithOwner: true,
    };
  }

  if (f.ciNotStarted) {
    const reason = ciNotStartedReason(f.ciNotStarted);
    return {status: 'set-aside', result: 'neutral', merged: false, error: reason, warning: null, halt: null, setAside: reason, ciNotStartedPr: f.ciNotStarted};
  }

  const waiting = waitingForVerify(f.pushed, f.merged, f.pr);
  const outOfTime = (f.timedOut || f.deadlineStop === true) && !f.conflictStop && !f.ownerReviews;
  if (waiting && f.pr && (f.claim !== 'stop' || outOfTime)) {
    const ended = f.timedOut ? `${timeoutText(f)}; ` : f.deadlineStop ? 'Stopped near its deadline; ' : '';
    return {
      status: 'waiting-verify',
      result: 'neutral',
      merged: false,
      error: null,
      warning: `${ended}${waiting}`,
      halt: null,
      ...(f.ownerReviews ? {} : {waitingPr: {number: f.pr.number, head: f.pr.head}}),
    };
  }

  if (f.claim === 'stop' && f.conflictStop) {
    const issue = /^issue-(\d+)$/.exec(f.ticket ?? '');
    const halt = conflictHalt(issue ? Number(issue[1]) : null, f.conflictStop);
    return {status: 'set-aside', result: 'neutral', merged: false, error: halt, warning: null, halt: null, conflictStop: f.conflictStop, setAside: halt};
  }

  if (f.claim === 'stop') {
    const reason = f.stopReason ?? 'the worker stopped and gave no reason';
    return {status: 'set-aside', result: 'neutral', merged: false, error: reason, warning: null, halt: null, setAside: reason};
  }

  const pushedNote = f.pushed && f.branch ? `${f.branch} pushed, not merged` : null;

  if (f.timedOut) {
    return failure('timeout', pushedNote ? `${timeoutText(f)}; ${pushedNote}` : timeoutText(f));
  }
  if (f.claim === 'complete') {
    return failure('failed', `Claimed complete but nothing merged into ${f.baseBranch}`);
  }
  if (pushedNote) return failure('partial', pushedNote);
  if (f.exitCode !== 0) {
    const model = f.model ? ` on ${f.model}` : '';
    const said = oneLine(f.harnessError);
    return failure('failed', said ? `Worker started${model} failed, exit code ${f.exitCode}: ${said}` : `Nothing merged or pushed${model}, exit code ${f.exitCode}`);
  }
  return failure('failed', `Nothing merged or pushed, exit code ${f.exitCode}`);
}

/**
 * The outcome when the engine took the ticket's pull request through verify and
 * merge itself. A refusal is a fix round, not a failure, until the rounds are
 * spent; unfinished checks are neither. Pure.
 */
export function finishedOutcome(finish: Exclude<Finish, {kind: 'none' | 'engine_changed'}>, ticket: string | null, round: FixRound, withOwner: number | null): Outcome {
  const neutral = {result: 'neutral', merged: false, error: null, halt: null} as const;
  switch (finish.kind) {
    case 'merged':
      return {status: 'completed', result: 'success', merged: true, error: null, warning: null, halt: null};
    case 'verified':
      return {...neutral, status: 'owner-review', warning: `PR #${finish.pr} for "${ticket}" is open for the owner to merge`, ownerReviewPr: finish.pr, ...(withOwner === finish.pr ? {alreadyWithOwner: true} : {})};
    case 'waiting':
      return {...neutral, status: 'waiting-verify', warning: `PR #${finish.pr} waits: ${finish.why}; a later iteration finishes it`, waitingPr: {number: finish.pr, head: finish.head}};
    case 'refused': {
      const reason = `PR #${finish.pr}: ${finish.why}`;
      if (round.spent) {
        const aside = `PR #${finish.pr} did not pass in ${round.round} rounds, so the loop hands the ticket to the owner. The last refusal: ${finish.why}`;
        return {...neutral, status: 'set-aside', error: aside, warning: null, setAside: aside};
      }
      return {...neutral, status: 'fix-round', warning: `${reason}; fix round ${round.round} follows`, fixRound: {reason, head: finish.head}};
    }
  }
}
