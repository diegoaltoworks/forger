/**
 * Merging a PR as a tool, so a worker cannot merge before CI has spoken: wait
 * until every check has finished, merge by squash only when all passed, and
 * confirm the merge from the PR's state rather than from gh's exit. The
 * decision is pure; the driver reads the PR through the injected runner.
 *
 * The code host acts on a closing reference only for a merge into the default
 * branch, so for any other base the ticket is closed here.
 */

import {MERGED_LABEL, type CommandRunner, type Tracker} from '../ports';
import {MERGED_LABEL_SPEC, deliveredLabels} from './labels';
import {verdictRefusal, readVerdicts} from './verdict-store';
import type {VerdictRecord} from './verify-input';
import {guardHoldReason} from './held';
import {issueOfTicket, ownerReviewLabelCommands, ownerReviewRefusal, type MergeMode} from './owner-review';
import {ticketFromBranch} from './run-facts';
import {sentBackOf, waitsForWorker, type SentBack} from './open-pr';
import {closingReferenceRefusal} from './verify-subject';
import {ciConfigured, viewPr, type ChecksConclusion, type PrFact} from './pr-checks';

export type MergeStep = {action: 'wait'} | {action: 'merge'} | {action: 'refuse'; reason: string} | {action: 'done'};

export interface MergeResult {
  pr: number;
  merged: boolean;
  checks: ChecksConclusion | 'unknown';
  failing_checks: string[];
  /** Why the PR was not merged; null when it was. */
  reason: string | null;
  /** True when the refusal leaves the pull request to the owner: its ticket says so, or it changes a guard file. */
  held?: boolean;
  /** Set when the PR merged but its ticket could not be closed. */
  ticket_warning?: string;
}

/** The refusal when the code host gave no readable answer, which says nothing about the pull request. */
export const UNREADABLE_PR = 'cannot read the PR';

/** What to do with a PR after waiting `waitedMs` of an allowed `timeoutMs`. */
export function mergeStep(pr: PrFact | null, verdicts: VerdictRecord[], waitedMs: number, timeoutMs: number, recorded?: (r: VerdictRecord) => boolean): MergeStep {
  if (!pr) return {action: 'refuse', reason: UNREADABLE_PR};
  if (pr.merged) return {action: 'done'};
  if (pr.state !== 'OPEN') return {action: 'refuse', reason: `PR #${pr.number} is ${pr.state.toLowerCase()}`};
  if (pr.checks === 'failure') {
    return {action: 'refuse', reason: `failing checks: ${pr.failing_checks.join(', ') || 'unnamed'}`};
  }
  if (pr.checks === 'pending') {
    if (waitedMs >= timeoutMs) {
      const missing = pr.missing_checks ? `; required checks not posted: ${pr.missing_checks.join(', ')}` : '';
      return {action: 'refuse', reason: `checks still pending after ${Math.round(timeoutMs / 1000)}s${missing}`};
    }
    return {action: 'wait'};
  }
  const unverified = verdictRefusal(verdicts, pr.head, recorded);
  if (unverified) return {action: 'refuse', reason: unverified};
  return {action: 'merge'};
}

/** A PR is merged only into the configured base branch; an unreadable base is no base. */
function baseRefusal(prNumber: number, base: string | null, baseBranch: string): string | null {
  if (base === baseBranch) return null;
  return `PR #${prNumber} targets ${base || 'an unreadable base'}, not the base branch ${baseBranch}`;
}

type Events = Parameters<typeof sentBackOf>[0];

/** The send-back that still covers the open pull request's head; null when there is none. Throws when the pull request cannot be read. */
export function standingSendBack(run: CommandRunner, events: Events, pr: number): SentBack | null {
  if (!events.some(e => e.event === 'sent_back')) return null;
  const view = JSON.parse(run(`gh pr view ${pr} --json state,headRefName,headRefOid`)) as {state?: string; headRefName?: string; headRefOid?: string};
  const ticket = ticketFromBranch(view.headRefName ?? null);
  if (view.state !== 'OPEN' || ticket === null) return null;
  const sentBack = sentBackOf(events, ticket);
  return waitsForWorker(sentBack, view.headRefOid) ? sentBack : null;
}

export interface MergeOptions {
  pr: number;
  baseBranch: string;
  /** Directory holding the verdict records `verify` wrote. */
  verdictsDir: string;
  /** Whether the engine wrote a verdict record as it reads; a passing record it did not write is refused. */
  recorded?: (r: VerdictRecord) => boolean;
  timeoutMs: number;
  /** Checks, by name, that must be posted and passed on the head. */
  requiredChecks?: readonly string[];
  /** The owner's send-back of the head; the merge refuses and leaves the labels alone. A read that throws refuses too. */
  sentBack?: () => SentBack | null;
  /** Who merges the ticket; `owner reviews` makes the merge refuse. */
  mode?: MergeMode;
  /** The guard files the pull request changes; a pull request that changes one is held for the owner. A read that throws holds it too. */
  guardFiles?: () => string[];
  /** How a pull request names its ticket; `key-in-title` refuses a body with a closing reference. */
  ticketNaming?: 'closing-reference' | 'backlog-id' | 'key-in-title';
  /** Where the ticket is closed after a merge the code host will not close it for. */
  delivered?: {tracker: () => Pick<Tracker, 'state' | 'labels' | 'apply'>; intakeLabel: string};
  /** Called when this call is what merged the PR, not when it was found merged. */
  onMerged?: (head: string) => void;
  pollMs?: number;
  sleep?: ((ms: number) => Promise<void>) | undefined;
}

function result(prNumber: number, pr: PrFact | null, reason: string | null): MergeResult {
  return {
    pr: prNumber,
    merged: reason === null,
    checks: pr?.checks ?? 'unknown',
    failing_checks: pr?.failing_checks ?? [],
    reason,
  };
}

function baseOf(run: CommandRunner, pr: number): string | null {
  try {
    return run(`gh pr view ${pr} --json baseRefName --jq .baseRefName`).trim() || null;
  } catch {
    return null;
  }
}

function bodyAndUrlOf(run: CommandRunner, pr: number): {body: string; url?: string} {
  try {
    const view = JSON.parse(run(`gh pr view ${pr} --json body,url`)) as {body?: string; url?: string};
    return {...view, body: view.body ?? ''};
  } catch {
    return {body: ''};
  }
}

/**
 * Closes the ticket of a merged PR. The marker label goes on before the close
 * and the intake label comes off after it, so a failure part way leaves an
 * issue the backlog still sees.
 */
function closeDelivered(run: CommandRunner, opts: MergeOptions): void {
  if (!opts.delivered || opts.ticketNaming !== 'closing-reference') return;
  const defaultBranch = run('gh repo view --json defaultBranchRef --jq .defaultBranchRef.name').trim();
  if (defaultBranch === '' || defaultBranch === opts.baseBranch) return;
  const pr = JSON.parse(run(`gh pr view ${opts.pr} --json baseRefName,headRefName,url`)) as {baseRefName?: string; headRefName?: string; url?: string};
  const issue = issueOfTicket(ticketFromBranch(pr.headRefName ?? null));
  if (issue === null || pr.baseRefName !== opts.baseBranch) return;
  const tracker = opts.delivered.tracker();
  if (tracker.state(issue).state !== 'OPEN') return;
  try {
    tracker.apply({kind: 'createLabel', ...MERGED_LABEL_SPEC});
  } catch {
    // It is there already; a label that is really missing fails the next write.
  }
  tracker.apply({kind: 'labels', ticket: issue, add: [MERGED_LABEL], remove: []});
  tracker.apply({kind: 'close', ticket: issue, comment: `Merged into \`${opts.baseBranch}\` by ${pr.url || `PR #${opts.pr}`}.`});
  const loop = deliveredLabels(opts.delivered.intakeLabel);
  const remove = tracker.labels(issue).filter(l => loop.includes(l));
  if (remove.length > 0) tracker.apply({kind: 'labels', ticket: issue, add: [], remove});
}

/** A merge is a fact whatever happens to the ticket, so a failure to close is told, not thrown. */
function merged(run: CommandRunner, opts: MergeOptions, pr: PrFact | null): MergeResult {
  const done = result(opts.pr, pr, null);
  try {
    closeDelivered(run, opts);
    return done;
  } catch (e) {
    return {...done, ticket_warning: `PR #${opts.pr} merged but its ticket was not closed: ${(e as Error).message}`};
  }
}

/** Makes the refusal's promise true: the pull request and its issue carry the owner-review label. A label that cannot be written is left for the next call. */
function labelOwnerReview(run: CommandRunner, opts: MergeOptions): void {
  let issue: number | null = null;
  try {
    const head = run(`gh pr view ${opts.pr} --json headRefName --jq .headRefName`).trim();
    issue = issueOfTicket(ticketFromBranch(head || null));
  } catch {
    // The pull request is labelled without its issue.
  }
  const marks = ownerReviewLabelCommands(opts.pr, issue);
  try {
    run(marks.pullRequest);
  } catch {
    // Retried by the next merge.
  }
  if (!marks.issue || !opts.delivered) return;
  try {
    opts.delivered.tracker().apply(marks.issue);
  } catch {
    // Retried by the next merge.
  }
}

export async function mergePr(run: CommandRunner, opts: MergeOptions): Promise<MergeResult> {
  const pollMs = opts.pollMs ?? 10_000;
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
  if (opts.sentBack) {
    let returned: SentBack | null;
    try {
      returned = opts.sentBack();
    } catch (e) {
      return result(opts.pr, null, `${UNREADABLE_PR} to tell whether the owner sent it back: ${(e as Error).message}`);
    }
    if (returned) return result(opts.pr, null, `PR #${opts.pr} was sent back by the owner and waits for a worker: ${returned.why}`);
  }
  const owned = ownerReviewRefusal(opts.mode ?? 'when green', opts.pr);
  if (owned) {
    labelOwnerReview(run, opts);
    return {...result(opts.pr, null, owned), held: true};
  }
  if (opts.guardFiles) {
    let held: string | null;
    try {
      held = guardHoldReason(opts.guardFiles(), opts.pr);
    } catch (e) {
      held = `PR #${opts.pr}: its changed files could not be read to check for guard files (${(e as Error).message}); the owner merges it`;
    }
    if (held) {
      labelOwnerReview(run, opts);
      return {...result(opts.pr, null, held), held: true};
    }
  }
  if (opts.ticketNaming === 'key-in-title') {
    const view = bodyAndUrlOf(run, opts.pr);
    const refused = closingReferenceRefusal(opts.ticketNaming, view.body, view.url);
    if (refused) return result(opts.pr, null, refused);
  }
  const ci = ciConfigured(run, opts.baseBranch);
  const read = () => viewPr(run, opts.pr, ci, opts.requiredChecks);

  for (let waited = 0; ; waited += pollMs) {
    const pr = read();
    const step = mergeStep(pr, readVerdicts(opts.verdictsDir, opts.pr), waited, opts.timeoutMs, opts.recorded);
    if (step.action === 'wait') {
      await sleep(pollMs);
      continue;
    }
    if (step.action === 'refuse') return result(opts.pr, pr, step.reason);
    if (step.action === 'done') return merged(run, opts, pr);

    const wrongBase = baseRefusal(opts.pr, baseOf(run, opts.pr), opts.baseBranch);
    if (wrongBase) return result(opts.pr, pr, wrongBase);

    // The verdict covers this head; GitHub refuses the merge if a push moved it since.
    run(`gh pr merge ${opts.pr} --squash --delete-branch --match-head-commit ${pr?.head}`);
    const after = read();
    if (after?.merged) {
      const done = merged(run, opts, after);
      opts.onMerged?.(after.head ?? pr?.head ?? '');
      return done;
    }
    return result(opts.pr, after ?? pr,`gh pr merge did not merge PR #${opts.pr}`);
  }
}
