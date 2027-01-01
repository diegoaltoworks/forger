/**
 * One iteration, start to settle: spawn the worker on the engine's pick, read
 * the git facts it left, decide the outcome and apply it to the state, the log
 * and the event file. The close-out of an iteration a dead runner left open
 * settles the same way. The outer loop that decides whether to start another
 * iteration lives in `runner.ts`.
 */

import {basename, join} from 'path';
import {quote} from '../tracker';
import {mergedBeforeStart} from './base-follow';
import {existsSync, writeFileSync} from 'fs';
import {LOCKFILE_INSTALLS} from './verify';
import {changedInstalls, fileHash, inWorktree, installLine, installRecordFile, projectLockfiles, readInstalled, ticketBranch, validTicket, worktreePath, writeInstalled} from './worktree';

import type {Backlog, Footprint} from '../backlog';
import {designDirection} from '../checks';
import {resolveModel, type WorkloopConfig} from '../config';
import type {AgentRunner, CommandRunner, ProbeRunner, Tracker} from '../ports';
import {parseClaim, type Claim} from './claim';
import {conflictComment, conflictReask, parseConflict, type Conflict} from './conflict';
import {prNeverStarted} from './ci-start';
import {asideKind, ciNotStartedComment, avoidedFootprints, avoidedTickets, setAsideComment, setAsideOnTracker, setAsideUpdate, ticketFingerprint, type AsideKind, type SetAsideEntry} from './aside';
import {engineChangedHalt} from './engine-changed';
import type {EventExtra, EventKind, TerminalEventKind} from './events';
import {declineUpdate, type DeclineEntry} from './decline';
import {clearDeclineRecord, readDeclineRecord} from './decline-io';
import type {AutomationState} from './state';
import {classifyExit} from './infra';
import type {StoredPlan} from '../pipeline';
import {formatIterationLog} from './iteration-log';
import type {Logger} from './logger';
import {verifyMerged} from './merged';
import {guardFilesOfPr} from './held';
import {approvedAhead, approvedMergeReason, effectiveMergeMode, issueOfTicket, ownerReviewLabelCommands, settleOwnerMerges, textNow} from './owner-review';
import {decideOutcome, finishedOutcome, type Outcome, type RunFacts} from './outcome';
import {ciConfigured, viewPr, type PrFact} from './pr-checks';
import type {Decision} from './verdict';
import {engineVerdicts, recordedDecision, verdictsHome} from './verdict-store';
import {actualOf, failedProbe, parseProbes, probeFailureComment, probePromptSection, runProbes, type ProbeRun} from './probe';
import {probeHandBack} from './probe-io';
import {buildPrompt, directionSection} from './prompt';
import {appendMark, clearMarks, runCommandsFile, SYSTEM_CLOCK, watchPhases, type PhaseClock} from './phases';
import {beforeWorker, finishPr, fixRound, handedOverPr, sentBackOf, type Finish, verdictSinceSendBack, waitedBefore, type OpenPrPorts} from './open-pr';
import {workerEnv} from './worker-env';
import {awaitMerge, closingPrOf, gatherFacts, lookAgain, takeSnapshot, ticketFromBranch, type GitRunFacts, type Pick, type RunSnapshot} from './run-facts';
import {type InFlightRun, endRun, type LoopStore, stallUpdate, startRun, updateRun} from './state';

/** What an iteration reads and writes, handed in by the runner that owns it. */
export interface IterationContext {
  projectRoot: string;
  config: WorkloopConfig;
  backlog: Backlog;
  store: LoopStore;
  logger: Logger;
  outputDir: string;
  gitRunner: CommandRunner;
  /** The tracker the loop's hand-backs go through. */
  tracker: Tracker;
  agent: AgentRunner;
  uuid: () => string;
  sleep: (ms: number) => Promise<void>;
  refreshBacklog(): Promise<void>;
  emit(kind: EventKind, iteration: number, ticket: string | null, reason: string | null, extra?: EventExtra): void;
  halt(reason: string, kind?: TerminalEventKind): void;
  /** Shows what the loop does now in its issue; never throws. */
  publishStatus?: (() => void) | undefined;
  /** Runs after a merged ticket is recorded; the structure review trigger. */
  afterMerge?: ((iteration: number, ticket: string | null) => void) | undefined;
  /** The pipeline plan for a ticket; absent or null leaves the run without one. */
  resolvePlan?: ((ticket: string | null) => StoredPlan | null) | undefined;
  /** Runs a probe command on the host; absent, probes are not run. */
  probeRunner?: ProbeRunner | undefined;
  /** The events recorded so far, for the facts about a run that only a recorded event holds. */
  events?: (() => {event: string; iteration: number; ticket: string | null; reason: string | null; head?: string | undefined}[]) | undefined;
  /** Exported to the worker, whose gates name it. */
  pluginRoot?: string | undefined;
  /** Where a worker started in `root` takes its commands from; absent, a pick records none. */
  workerCommands?: ((root: string) => 'engine' | 'other') | undefined;
  /** Finds and finishes a picked ticket's open pull request before a worker; absent, every pick starts a worker. */
  openPr?: OpenPrPorts | undefined;
  /** The worker builds in a clone of its own, so no reflog here tells of its branch. */
  workerLeavesHost?: boolean | undefined;
  /** The clock a run's phases are timed on; absent, the system's. */
  clock?: PhaseClock | undefined;
}

/**
 * Where one run happens when workers share the loop (ADR 0011): its own
 * worktree, so its git facts, its decline record and its verdicts are read
 * there, and the main checkout is never the worker's tree.
 */
export interface Placement {
  ticket: string;
  cwd: string;
  /** Git calls that act on the worktree. */
  gitRunner: CommandRunner;
  /** Ends the worker's process group when aborted. */
  abort?: AbortSignal | undefined;
  /** Runs the frozen install in a folder of the worktree through the sandbox the worker runs in; absent, no install runs. */
  install?: ((command: string, dir: string) => Promise<{ok: boolean; output: string}>) | undefined;
  /** The files still in conflict with base after the worker's attempt; null when none. */
  conflicts(): string[] | null;
  /** Commits what the run left uncommitted to the ticket's branch; true when a commit was made. A failure is logged and keeps the worktree. */
  keepWork(): boolean;
  /** Takes the worktree down; a conflicted branch is dropped with it. */
  finish(conflicted: boolean): void;
}

function pickOf(ctx: IterationContext, ticket: string | null): Pick | undefined {
  return ticket === null ? undefined : {ticket, isTicket: id => ctx.backlog.has(id), elsewhere: ctx.workerLeavesHost === true};
}

export function lastCommits(git: CommandRunner, branch: string): string[] {
  const out = git(`git log -3 --format="%h %s" ${quote(branch)}`);
  return out === '' ? [] : out.split('\n');
}

/** Whether the pull request changes a guard file; one whose diff cannot be read counts as held. */
function touchesGuard(ctx: IterationContext, pr: number | undefined): boolean {
  if (pr === undefined) return false;
  try {
    return guardFilesOfPr(ctx.gitRunner, ctx.projectRoot, pr).length > 0;
  } catch {
    return true;
  }
}

function verify(ctx: IterationContext): string | null {
  const {state, log, output, halt, lock, events, declined, verdicts} = ctx.config.paths;
  const ignore = [state, log, output, halt, lock, events, declined, verdicts, ...ctx.config.local_only];
  return verifyMerged(ctx.gitRunner, ctx.config.base_branch, ignore);
}

/** Empty unless the ticket is labelled `ui`; a config or tracker that cannot be read costs the pointer, not the run. */
function uiDirection(ctx: IterationContext, root: string, issue: number | null): string {
  if (issue === null) return '';
  try {
    const direction = designDirection(root);
    return direction && ctx.tracker.facts(issue).labels.includes('ui') ? directionSection(direction) : '';
  } catch (e) {
    ctx.logger.log('WARN', `The design direction was not named to the worker: ${(e as Error).message}`);
    return '';
  }
}

export async function runIteration(
  ctx: IterationContext,
  iteration: number,
  countStall = true,
  placement?: Placement
): Promise<boolean> {
  try {
    return await runToSettled(ctx, iteration, countStall, placement);
  } finally {
    ctx.publishStatus?.();
  }
}

async function runToSettled(ctx: IterationContext, iteration: number, countStall: boolean, placement: Placement | undefined): Promise<boolean> {
  const state = ctx.store.load();
  recordOwnerMerges(ctx, state);
  const git = placement?.gitRunner ?? ctx.gitRunner;
  const root = placement?.cwd ?? ctx.projectRoot;
  const outputFile = join(ctx.outputDir, `iteration-${iteration}.log`);
  const sessionId = ctx.uuid();

  ctx.logger.log('INFO', `Starting iteration ${iteration}`);

  state.iteration = iteration;
  state.status = 'running';
  startRun(state, {ticket: null, pid: null, session_id: sessionId, snapshot: null, started_at: new Date().toISOString()});
  ctx.store.save(state);

  // Capture the ticket we are ABOUT to work before the agent runs. Reading it
  // afterwards records the *next* not-started ticket instead of the one just
  // implemented, so completed_tasks would lag a ticket behind.
  const attemptedTask = placement ? placement.ticket : ctx.backlog.next();
  const plan = ctx.resolvePlan?.(attemptedTask) ?? null;
  updateRun(state, sessionId, {ticket: attemptedTask, plan});
  ctx.store.save(state);
  ctx.publishStatus?.();
  if (attemptedTask) ctx.emit('picked', iteration, attemptedTask, null, ctx.workerCommands ? {commands: ctx.workerCommands(root)} : undefined);
  const pickedIssue = issueOfTicket(attemptedTask);
  if (pickedIssue !== null) for (const line of ctx.tracker.moveStatus(pickedIssue, 'started')) ctx.logger.log('WARN', line);

  // Read before the run: a worker that hands the ticket over takes it out of the queue, and its text with it.
  const ownBody = attemptedTask ? ctx.backlog.body(attemptedTask) : null;
  const {timeoutMinutes, killGraceSeconds} = ctx.config.limits;
  const probes = attemptedTask && ctx.probeRunner ? runProbes(parseProbes(ctx.backlog.body(attemptedTask)), c => ctx.probeRunner!(c, root, timeoutMinutes * 60 * 1000)) : [];
  const failed = failedProbe(probes);
  if (failed) {
    // Not a worker's failure: no count, no stall, no halt; the ticket leaves the queue and the next pick is another.
    handBackProbe(ctx, iteration, attemptedTask, failed);
    const after = ctx.store.load();
    endRun(after, sessionId);
    after.status = ctx.store.isHalted() ? 'halted' : after.in_flight.length > 0 ? 'running' : 'ready';
    ctx.store.save(after);
    await ctx.refreshBacklog();
    placement?.finish(false);
    return false;
  }
  const sentBack = attemptedTask ? sentBackOf(ctx.events?.() ?? [], attemptedTask) : null;
  const pickedText = textNow(ctx.tracker, attemptedTask, ownBody);
  const early = attemptedTask && ctx.openPr ? await beforeWorker(attemptedTask, effectiveMergeMode(pickedText) === 'owner reviews', ctx.openPr, pr => ctx.emit('branch_updated', iteration, attemptedTask, `PR #${pr}`), sentBack) : null;
  if (early?.merged) return settleEarlyMerge(ctx, sessionId, iteration, attemptedTask, early.pr, approvedAhead(pickedText), countStall, placement);
  if (early?.detail) ctx.logger.log('WARN', early.detail);
  // Checks that GitHub never started say nothing about the change: no round is spent, and the run sets the ticket aside.
  const stopped = early?.finish && !ciRefused(git, early.finish) ? engineFinish(ctx, iteration, attemptedTask, early.finish, false) : null;
  if (stopped && stopped.status !== 'fix-round') {
    const settled = settle(ctx, sessionId, iteration, attemptedTask, false, stopped, countStall && stopped.setAside === undefined, null, attemptedTask === null ? null : ctx.backlog.footprint(attemptedTask, ownBody), 'ticket');
    if (stopped.ownerReviewPr !== undefined) moveTicket(ctx, attemptedTask, 'review');
    await ctx.refreshBacklog();
    placement?.finish(false);
    return settled;
  }
  if (stopped?.fixRound) recordFixRound(ctx, iteration, attemptedTask, stopped.fixRound);
  const installFailed = attemptedTask && placement ? await installBeforeWorker(ctx, placement, attemptedTask) : null;
  if (installFailed) {
    ctx.logger.log('ERROR', `The install failed for ${attemptedTask}: ${installFailed}`);
    const outcome: Outcome = {status: 'failed', result: 'failure', merged: false, error: `The install failed before the worker started: ${installFailed}`, warning: null, halt: null};
    const settled = settle(ctx, sessionId, iteration, attemptedTask, false, outcome, false);
    await ctx.refreshBacklog();
    placement?.finish(false);
    return settled;
  }
  const deadline = new Date(Date.now() + timeoutMinutes * 60 * 1000);
  const extra = [probePromptSection(probes), early?.note ?? '', uiDirection(ctx, root, pickedIssue)].filter(s => s !== '').join('\n\n');
  const prompt = buildPrompt(ctx.config, iteration, state.completed_tasks, attemptedTask, placement !== undefined, deadline, extra);
  const tier = ctx.backlog.tier(attemptedTask);
  ctx.logger.log('INFO', `Running the agent (session: ${sessionId.slice(0, 8)}...)`);
  if (attemptedTask) {
    ctx.logger.log('INFO', `Ticket: ${attemptedTask} [${tier.model}, $${tier.budget}] session ${sessionId}`);
  }

  const model = resolveModel(tier.model, ctx.config.models);
  if (ctx.agent.spendLimit?.([model]) === 'none') {
    ctx.logger.log('WARN', `The ${ctx.agent.harnessId ?? 'harness'} harness reports no usage for ${model}: this run has no spend limit, only the ${timeoutMinutes} minute timeout`);
  }
  const base = ctx.config.base_branch;
  // An empty base SHA marks a run in a worktree, which the close-out of a dead
  // runner reads from the ticket's own branch.
  const atStart = takeSnapshot(git, base);
  const snapshot = placement ? {...atStart, baseSha: ''} : atStart;
  updateRun(state, sessionId, {snapshot});
  ctx.store.save(state);
  // A record left by an earlier run must not speak for this one.
  const declinedFile = join(root, ctx.config.paths.declined);
  clearDeclineRecord(declinedFile);
  const clock = ctx.clock ?? SYSTEM_CLOCK;
  clearMarks(ctx.outputDir, iteration);
  const watch = watchPhases(git, {ticket: attemptedTask, baseBranch: base, requiredChecks: ctx.config.required_checks, outputDir: ctx.outputDir, iteration}, clock);
  const startTime = clock.now();
  const startedAt = new Date(startTime).toISOString();
  const result = await ctx.agent
    .run({
      prompt,
      sessionId,
      tier,
      model,
      workerCommand: ctx.config.worker_command,
      cwd: root,
      env: workerEnv(attemptedTask, iteration, ctx.pluginRoot, deadline, placement?.cwd, ctx.projectRoot),
      timeoutMinutes,
      killGraceSeconds,
      abort: placement?.abort,
      onStart: pid => {
        const current = ctx.store.load();
        updateRun(current, sessionId, {pid});
        ctx.store.save(current);
        ctx.logger.log('INFO', `Started the worker of ${attemptedTask ?? 'no ticket'} as pid ${pid} for ${basename(ctx.projectRoot)}`);
      },
      pluginRoot: ctx.pluginRoot,
    })
    .finally(() => watch.stop());
  ctx.logger.log('INFO', `The worker finished in ${Math.round((clock.now() - startTime) / 1000)}s (exit: ${result.exitCode})`);
  // The worker changes ticket statuses while it runs; this read also serves
  // the loop's next remaining-work check.
  await ctx.refreshBacklog();

  const gather = (): GitRunFacts => gatherFacts(git, base, snapshot, undefined, closingPrOf(ctx.tracker), pickOf(ctx, attemptedTask), ctx.config.required_checks);
  let gitFacts = gather();
  const mergedBefore = gitFacts.merged && gitFacts.pr !== null && mergedBeforeStart(git, gitFacts.pr.number, atStart.baseSha);
  // A branch that names no backlog ticket (a typo fix, a recovery branch)
  // leaves the run held to the engine's pick.
  const branchTicket = ticketFromBranch(gitFacts.branch);
  const taken = branchTicket && ctx.backlog.has(branchTicket) ? branchTicket : null;
  const ticket = taken ?? attemptedTask;
  if (taken && taken !== attemptedTask) {
    ctx.logger.log('INFO', `Worker took ${taken} (engine picked ${attemptedTask ?? 'none'})`);
  }
  const backlogCompleted = ticket !== null && ctx.backlog.isCompleted(ticket);
  if (backlogCompleted && !gitFacts.merged) gitFacts = await awaitMerge(() => lookAgain(git, base, ticket, closingPrOf(ctx.tracker), gather, ctx.config.required_checks), ctx.sleep);

  const claim = parseClaim(result.output);
  const record = readDeclineRecord(declinedFile);
  const conflict = placement && !gitFacts.merged && gitFacts.pushed ? placement.conflicts() : null;
  const exit = classifyExit(result.exitCode, result.output, result.timedOut, result.inputError ?? null);
  const ticketText = ticket === null ? null : textNow(ctx.tracker, ticket, ctx.backlog.body(ticket) ?? (ticket === attemptedTask ? ownBody : null));
  const handedOver = handedOverOf(ctx, git, ticket, gitFacts);
  const ownerReviews = effectiveMergeMode(ticketText) === 'owner reviews' || touchesGuard(ctx, gitFacts.pr?.number ?? handedOver?.pr.number);
  const finishes =
    ctx.openPr !== undefined && ticket !== null && ticket === attemptedTask && gitFacts.pr?.state === 'OPEN' && conflict === null &&
    exit.kind !== 'infrastructure' && record?.ticket !== attemptedTask && (claim.claim !== 'stop' || claim.deadline === true) &&
    !ctx.store.isHalted() && placement?.abort?.aborted !== true;
  const reached: Finish = finishes && ctx.openPr && ticket ? await finishPr(ticket, markedPorts(ctx, iteration, ctx.openPr, clock), {ownerReviews, sentBack, leavePending: true, onUpdated: pr => ctx.emit('branch_updated', iteration, ticket, `PR #${pr}`)}) : {kind: 'none'};
  // The ports may not know the head; the run's own facts do.
  const finish: Finish = (reached.kind === 'waiting' || reached.kind === 'refused') && reached.head === null ? {...reached, head: gitFacts.pr?.head ?? null} : reached;
  const ciNotStarted = ciRefused(git, finish) ?? (!gitFacts.merged && gitFacts.pr?.state === 'OPEN' && gitFacts.pr.checks === 'failure' && prNeverStarted(git, gitFacts.pr.number) ? gitFacts.pr.number : null);
  if (finish.kind === 'merged') {
    await ctx.refreshBacklog();
    gitFacts = {...gitFacts, merged: true};
    if (!placement) followAfterMerge(ctx, base);
  }
  const finished = finish.kind === 'none' || ciNotStarted !== null ? null : engineFinish(ctx, iteration, ticket, finish, true);
  const endTime = clock.now();
  const duration = Math.round((endTime - startTime) / 1000);
  const phases = watch.finish(startTime, endTime);

  const logFacts = {
    iteration,
    ticket,
    enginePick: attemptedTask,
    elapsedSeconds: duration,
    phases,
    atDeadline: result.timedOut && gitFacts.pr?.state === 'OPEN',
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    timeoutMinutes,
    output: result.output,
    startedAt,
    parallelism: ctx.config.parallelism,
    plan,
    ...(result.timedOut
      ? {progress: {branch: gitFacts.branch, commits: gitFacts.branch ? lastCommits(git, gitFacts.branch) : [], pr: gitFacts.pr ? {number: gitFacts.pr.number, state: gitFacts.pr.state} : null}}
      : {}),
  };
  writeFileSync(outputFile, formatIterationLog(logFacts));
  if (result.overSpend) ctx.logger.log('WARN', `Spend limit $${result.overSpend.limitUsd} passed (reported $${result.overSpend.spentUsd}); worker stopped`);

  const conflictStop = claim.conflictBlock === undefined ? null : await completeConflict(ctx, claim, {prompt, sessionId, tier, model, root, timeoutMinutes, killGraceSeconds, deadline, attemptedTask, iteration});
  clearDeclineRecord(declinedFile);
  // Whatever the run's outcome: the ticket already left the queue, and the record file is gone.
  if (record) ctx.emit('declined', iteration, record.ticket, `${record.reason}: ${record.detail}`, record.parts ? {parts: record.parts} : undefined);
  const engineChanged = engineChangedHalt(ctx.events?.() ?? [], iteration, attemptedTask);
  const outcome = finished ?? decideOutcome({
    ...gitFacts,
    mergedBefore,
    handedOver,
    infraError: exit.kind === 'infrastructure' ? exit.reason : null,
    conflict,
    ticket,
    enginePick: attemptedTask,
    declined: record?.ticket ?? null,
    claim: claim.claim,
    stopReason: claim.stopReason,
    deadlineStop: claim.deadline === true,
    exitCode: result.exitCode,
    model,
    harnessError: result.harnessError ?? null,
    signal: result.signal,
    timedOut: result.timedOut,
    timeoutMinutes,
    baseBranch: base,
    backlogCompleted,
    unclean: gitFacts.merged && !placement ? verify(ctx) : null,
    verdict: verdictSinceSendBack(verdictOf(ctx, gitFacts.pr), gitFacts.pr?.head, ticket === attemptedTask ? sentBack : null),
    ownerReviews,
    conflictStop,
    engineChanged,
    ciNotStarted,
  });

  if (outcome.merged && gitFacts.pr && approvedAhead(ticketText)) outcome.approvedPr = gitFacts.pr.number;

  // Rewritten with the decided status so measures can read it back from the file.
  writeFileSync(outputFile, formatIterationLog({...logFacts, status: outcome.status}));

  const declined: DeclineEntry | null =
    outcome.status === 'declined' && record ? {ticket: record.ticket, reason: record.reason, iteration} : null;
  const body = ticket === attemptedTask ? ownBody : ticket === null ? null : ctx.backlog.body(ticket);
  if (placement && keepsWork(outcome) && placement.keepWork()) outcome.keptWork = true;
  // Every ticket meets a CI that does not start, whatever its own verdict says.
  const kind = outcome.setAside === undefined ? undefined : outcome.ciNotStartedPr !== undefined ? 'shared' : finished ? 'ticket' : asideKind(outcome.setAside, {conflict: outcome.conflictStop !== undefined, verdict: verdictOf(ctx, gitFacts.pr)});
  if (outcome.fixRound) recordFixRound(ctx, iteration, ticket, outcome.fixRound);
  const settled = settle(ctx, sessionId, iteration, ticket, backlogCompleted, outcome, countStall && !engineChanged && kind !== 'ticket' && outcome.ciNotStartedPr === undefined, declined, ticket === null ? null : ctx.backlog.footprint(ticket, body), kind);
  if (finished?.ownerReviewPr !== undefined) moveTicket(ctx, ticket, 'review');
  if (finished?.merged && gitFacts.pr) moveTicket(ctx, ticket, 'done', gitFacts.pr.number);
  placement?.finish(outcome.status === 'conflict');
  // The hand-over writes the label that takes the ticket out of the queue after the read above.
  if (outcome.ownerReviewPr !== undefined) await ctx.refreshBacklog();
  return settled;
}

/**
 * Runs the frozen install for each of the project's lockfiles that changed since the worktree last
 * installed it, through the worker's own sandbox. Null when none failed (or none ran); else the failed command and why.
 */
async function installBeforeWorker(ctx: IterationContext, placement: Placement, ticket: string): Promise<string | null> {
  if (!placement.install) {
    ctx.logger.log('WARN', `No install ran for ${ticket}: its sandbox cannot run one apart from the engine`);
    return null;
  }
  let tracked: string[];
  let record: string;
  try {
    tracked = placement.gitRunner('git ls-files').split('\n').map(l => l.trim()).filter(Boolean);
    record = installRecordFile(placement.gitRunner('git rev-parse --absolute-git-dir').trim());
  } catch (e) {
    ctx.logger.log('WARN', `No install ran for ${ticket}: ${(e as Error).message}`);
    return null;
  }
  const installed = readInstalled(record);
  for (const lock of changedInstalls(projectLockfiles(tracked, LOCKFILE_INSTALLS), installed, file => fileHash(join(placement.cwd, file)))) {
    const line = installLine(lock);
    ctx.logger.log('INFO', `${lock.file} changed in the worktree of ${ticket}; running \`${line}\``);
    const done = await placement.install(line, placement.cwd);
    if (!done.ok) return `\`${line}\`: ${done.output}`;
    installed[lock.file] = lock.hash;
    writeInstalled(record, installed);
  }
  return null;
}

/** Moves the ticket on a tracker that keeps a status; a move that cannot be made is logged, never a failure. */
function moveTicket(ctx: IterationContext, ticket: string | null, event: 'review' | 'done', pr?: number): void {
  const issue = issueOfTicket(ticket);
  if (issue === null) return;
  try {
    const url = pr === undefined ? undefined : ctx.gitRunner(`gh pr view ${pr} --json url --jq .url`).trim() || undefined;
    for (const line of ctx.tracker.moveStatus(issue, event, url)) ctx.logger.log('WARN', line);
  } catch (e) {
    ctx.logger.log('WARN', `${event} move of ${ticket}: ${(e as Error).message}`);
  }
}

/** The ports with the time of each `verify` and `merge` noted for the run's phases. */
function markedPorts(ctx: IterationContext, iteration: number, ports: OpenPrPorts, clock: PhaseClock): OpenPrPorts {
  return {
    ...ports,
    async verify(pr) {
      const from = clock.now();
      appendMark(ctx.outputDir, iteration, {step: 'verify-start', at: from});
      let pass = false;
      try {
        const answer = await ports.verify(pr, runCommandsFile(ctx.outputDir, iteration));
        pass = answer.decision === 'pass';
        return answer;
      } finally {
        appendMark(ctx.outputDir, iteration, {step: 'verify', from, to: clock.now(), pass});
      }
    },
    async merge(pr) {
      const answer = await ports.merge(pr);
      if (answer.merged) appendMark(ctx.outputDir, iteration, {step: 'merge', at: clock.now()});
      return answer;
    },
  };
}

/** The pull request the engine refused when the cause is CI that GitHub never started; else null. */
function ciRefused(git: CommandRunner, finish: Finish): number | null {
  return finish.kind === 'refused' && prNeverStarted(git, finish.pr) ? finish.pr : null;
}

/** What the engine's own verify and merge mean for the run. A refusal for a changed engine is recorded, since the halt names it. */
function engineFinish(ctx: IterationContext, iteration: number, ticket: string | null, finish: Exclude<Finish, {kind: 'none'}>, afterRun: boolean): Outcome {
  if (finish.kind === 'engine_changed') {
    const event = {event: 'engine_changed', iteration, ticket, reason: `verify: ${finish.paths.join(', ')}`};
    ctx.emit('engine_changed', iteration, ticket, event.reason);
    const halt = engineChangedHalt([event], iteration, ticket);
    return {status: 'error', result: 'neutral', merged: false, error: halt, warning: null, halt};
  }
  const events = ctx.events?.() ?? [];
  const sentBack = finish.kind === 'refused' && finish.sentBack && !afterRun;
  const round = sentBack || finish.kind !== 'refused' ? {round: 0, isNew: false, spent: false} : fixRound(events, ticket ?? '', finish.head, ctx.config.limits.maxVerifyRounds, afterRun, finish.from);
  const outcome = finishedOutcome(finish, ticket, round, ticket === null ? null : handedOverPr(events, ticket));
  if (!round.isNew) delete outcome.fixRound;
  return outcome;
}

function recordFixRound(ctx: IterationContext, iteration: number, ticket: string | null, round: {reason: string; head: string | null}): void {
  ctx.emit('fix_round', iteration, ticket, round.reason, round.head === null ? undefined : {head: round.head});
}

/** A worker without a worktree of its own ran in this checkout, which the merge left behind its remote. Best effort. */
function followAfterMerge(ctx: IterationContext, base: string): void {
  try {
    ctx.gitRunner(`git fetch --quiet origin ${quote(base)}`);
    if (ctx.gitRunner('git branch --show-current').trim() === base) ctx.gitRunner(`git merge --ff-only --no-autostash ${quote(`origin/${base}`)}`);
  } catch (e) {
    ctx.logger.log('WARN', `${base} was not brought up to date after the merge: ${(e as Error).message}`);
  }
}

/** Records a merge the engine made before any worker: the ticket is completed and no session was spent on it. */
async function settleEarlyMerge(ctx: IterationContext, sessionId: string, iteration: number, ticket: string | null, pr: number, approved: boolean, countStall: boolean, placement?: Placement): Promise<boolean> {
  ctx.logger.log('INFO', `PR #${pr} for ${ticket} was open and green; the engine verified and merged it, no worker started`);
  followAfterMerge(ctx, ctx.config.base_branch);
  await ctx.refreshBacklog();
  const backlogCompleted = ticket !== null && ctx.backlog.isCompleted(ticket);
  const outcome: Outcome = {status: 'completed', result: 'success', merged: true, error: null, warning: null, halt: null, ...(approved ? {approvedPr: pr} : {})};
  const settled = settle(ctx, sessionId, iteration, ticket, backlogCompleted, outcome, countStall);
  moveTicket(ctx, ticket, 'done', pr);
  placement?.finish(false);
  return settled;
}

/**
 * Tickets left for the owner whose PR the owner has since merged read
 * completed in the tracker; they count as completed now.
 */
function recordOwnerMerges(ctx: IterationContext, state: AutomationState): void {
  if (state.owner_review_tasks.length === 0) return;
  const settled = settleOwnerMerges(state.owner_review_tasks, state.completed_tasks, t => ctx.backlog.isCompleted(t));
  if (settled.completed.length === 0) return;
  state.owner_review_tasks = settled.pending;
  state.completed_tasks = settled.completed_tasks;
  state.completed_iterations += settled.completed.length;
  state.last_completed_at = new Date().toISOString();
  for (const t of settled.completed) ctx.logger.log('SUCCESS', `The owner merged ${t}`);
  ctx.store.save(state);
}

/** Labels the issue, comments the failed probe and records the event; a tracker failure halts, since the ticket would be picked again. */
function handBackProbe(ctx: IterationContext, iteration: number, ticket: string | null, failed: ProbeRun): void {
  const issue = issueOfTicket(ticket);
  ctx.logger.log('WARN', `Probe \`${failed.probe.command}\` failed for ${ticket}: ${actualOf(failed.result)}`);
  ctx.emit('probe_failed', iteration, ticket, `\`${failed.probe.command}\` expected ${failed.probe.expected}; got ${actualOf(failed.result)}`);
  if (issue === null || ctx.tracker.queue !== 'tracker') return;
  try {
    probeHandBack(ctx.tracker, issue, probeFailureComment(failed), ctx.config.tracker.label);
  } catch (e) {
    ctx.halt(`Infrastructure error (probe): could not hand ${ticket} back: ${e instanceof Error ? e.message : String(e)}`);
  }
}

interface ReaskContext {
  prompt: string;
  sessionId: string;
  tier: ReturnType<IterationContext['backlog']['tier']>;
  model: string;
  root: string;
  timeoutMinutes: number;
  killGraceSeconds: number;
  deadline: Date;
  attemptedTask: string | null;
  iteration: number;
}

/**
 * The conflict a stop carries, complete: a block with a gap is rejected and the
 * worker is asked once more; a second incomplete block is an ordinary stop.
 */
async function completeConflict(ctx: IterationContext, claim: Claim, r: ReaskContext): Promise<Conflict | null> {
  const first = parseConflict(claim.conflictBlock ?? '');
  if (first.ok) return first.conflict;
  ctx.logger.log('WARN', `Conflict stop rejected: ${first.problems.join('; ')}; asking once more`);
  const again = await ctx.agent.run({
    prompt: `${r.prompt}\n\n${conflictReask(first.problems)}`,
    sessionId: r.sessionId,
    tier: r.tier,
    model: r.model,
    workerCommand: ctx.config.worker_command,
    cwd: r.root,
    env: workerEnv(r.attemptedTask, r.iteration, ctx.pluginRoot, r.deadline, r.root === ctx.projectRoot ? undefined : r.root, ctx.projectRoot),
    timeoutMinutes: r.timeoutMinutes,
    killGraceSeconds: r.killGraceSeconds,
    readOnly: true,
    pluginRoot: ctx.pluginRoot,
  });
  const second = parseClaim(again.output);
  const parsed = second.conflictBlock === undefined ? null : parseConflict(second.conflictBlock);
  if (parsed?.ok) return parsed.conflict;
  ctx.logger.log('WARN', `Conflict stop rejected again: ${parsed ? parsed.problems.join('; ') : 'no conflict block'}; recorded as an ordinary stop`);
  return null;
}

/** Labels the issue needs-human and posts the reason or the options; a tracker failure is logged, the ticket is set aside either way. */
function handToOwnerOnStop(ctx: IterationContext, ticket: string | null, reason: string, conflict: Conflict | undefined, keptWork: boolean, ciNotStarted: boolean): void {
  const issue = issueOfTicket(ticket);
  if (issue === null || ctx.tracker.queue !== 'tracker') return;
  const comment = conflict ? conflictComment(issue, conflict) : ciNotStarted ? ciNotStartedComment(reason) : setAsideComment(issue, reason, keptWork);
  for (const problem of setAsideOnTracker(ctx.tracker, issue, comment, conflict !== undefined)) ctx.logger.log('WARN', problem);
}

/** The head of the base branch on the remote; null when it cannot be read. */
export function remoteBaseHead(ctx: IterationContext): string | null {
  try {
    return ctx.gitRunner(`git ls-remote origin ${quote(`refs/heads/${ctx.config.base_branch}`)}`).split(/\s/)[0] || null;
  } catch {
    return null;
  }
}

/** Keeps the ticket as the hand-over left it, so `recover` can tell whether anyone has touched it since. */
function rememberTicket(ctx: IterationContext, ticket: string): void {
  const issue = issueOfTicket(ticket);
  if (issue === null || ctx.tracker.queue !== 'tracker') return;
  try {
    const seen = ticketFingerprint(ctx.tracker.facts(issue));
    const state = ctx.store.load();
    state.set_aside_tasks = state.set_aside_tasks.map(e => (e.ticket === ticket ? {...e, seen} : e));
    ctx.store.save(state);
  } catch (e) {
    ctx.logger.log('WARN', `Could not read #${issue} after setting it aside: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * The PR of a ticket already handed to the owner, for a run that left none of
 * its own: a worker that finds the work done never leaves the base branch.
 */
function handedOverOf(ctx: IterationContext, git: CommandRunner, ticket: string | null, run: GitRunFacts): NonNullable<RunFacts['handedOver']> | null {
  if (ticket === null || run.merged || run.pr !== null) return null;
  const number = handedOverPr(ctx.events?.() ?? [], ticket);
  const pr = number === null ? null : viewPr(git, number, ciConfigured(git, ctx.config.base_branch), ctx.config.required_checks);
  return pr && {pr, verdict: verdictOf(ctx, pr)};
}

/** Marks the PR and its issue, and records the event unless the owner already has the PR; label failures are logged, not fatal. */
function handToOwner(ctx: IterationContext, iteration: number, ticket: string | null, pr: number, already: boolean): void {
  const marks = ownerReviewLabelCommands(pr, issueOfTicket(ticket));
  const attempts: Array<[string, () => void]> = [[marks.pullRequest, () => void ctx.gitRunner(marks.pullRequest)]];
  if (marks.issue) {
    const write = marks.issue;
    attempts.push([`the ${write.kind} write on #${write.ticket}`, () => void ctx.tracker.apply(write)]);
  }
  for (const [what, attempt] of attempts) {
    try {
      attempt();
    } catch (e) {
      ctx.logger.log('WARN', `Could not run \`${what}\`: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!already) ctx.emit('owner_review', iteration, ticket, `PR #${pr}`);
}

/**
 * Applies a decided outcome to the state, the log and the event file. Shared
 * by a finished run and by the close-out of an iteration a dead runner left
 * open.
 */
function settle(
  ctx: IterationContext,
  sessionId: string,
  iteration: number,
  ticket: string | null,
  backlogCompleted: boolean,
  outcome: Outcome,
  countStall: boolean,
  declined: DeclineEntry | null = null,
  footprint: Footprint | null = null,
  kind: AsideKind = 'shared'
): boolean {
  const {maxStallIterations, maxConsecutiveDeclines, maxSetAside} = ctx.config.limits;
  // Read afresh: other runs wrote the state while this one was away.
  const state = ctx.store.load();
  endRun(state, sessionId);
  state.status = ctx.store.isHalted() ? 'halted' : state.in_flight.length > 0 ? 'running' : outcome.status;
  if (outcome.result === 'success') {
    ctx.logger.log('SUCCESS', `Iteration ${iteration} merged ${ticket ?? 'a change'}`);
    state.last_completed_at = new Date().toISOString();
    state.completed_iterations++;
    state.consecutive_failures = 0;
    state.last_error = null;
    // Merged is the fact; the backlog naming the ticket completed is what
    // makes the name safe to feed the next prompt as history.
    if (ticket && backlogCompleted && !state.completed_tasks.includes(ticket)) {
      state.completed_tasks.push(ticket);
    }
    // An approved ticket the engine merged is no longer waiting for the owner's merge.
    state.owner_review_tasks = state.owner_review_tasks.filter(t => t !== ticket);
    if (outcome.merged && outcome.result === 'success') ctx.emit('merged', iteration, ticket, outcome.approvedPr === undefined ? null : approvedMergeReason(outcome.approvedPr));
  } else if (outcome.result === 'failure') {
    ctx.logger.log('ERROR', `Iteration ${iteration}: ${outcome.error}`);
    state.failed_iterations++;
    state.consecutive_failures++;
    state.last_error = outcome.error;
  } else if (outcome.status === 'owner-review') {
    if (ticket && !state.owner_review_tasks.includes(ticket)) state.owner_review_tasks.push(ticket);
  } else if (outcome.status === 'waiting-verify' || outcome.status === 'fix-round') {
    ctx.logger.log('INFO', `Iteration ${iteration}: ${outcome.warning}`);
  } else if (outcome.setAside === undefined && outcome.status !== 'already-merged') {
    ctx.logger.log('WARN', `Iteration ${iteration} signaled STOP`);
  }
  if (outcome.warning && outcome.status !== 'waiting-verify' && outcome.status !== 'fix-round') ctx.logger.log('WARN', `Iteration ${iteration}: ${outcome.warning}`);

  // The first iteration after a start has no earlier run in this session to
  // have stalled behind, so it is never counted.
  const handedOver = outcome.status === 'owner-review' && !outcome.alreadyWithOwner;
  // A head that already waited says the run between added nothing: that one counts,
  // or a pull request `verify` keeps refusing would take workers without end.
  const newlyWaiting = outcome.waitingPr !== undefined && !waitedBefore(ctx.events?.() ?? [], ticket, outcome.waitingPr.head);
  // Fix rounds have their own limit, after which the ticket is the owner's.
  const inFixRound = outcome.status === 'fix-round';
  const stall = countStall && !newlyWaiting && !inFixRound
    ? stallUpdate(state.stall_count, outcome.merged || handedOver, maxStallIterations)
    : {stall_count: state.stall_count, stalled: false};
  state.stall_count = stall.stall_count;
  const declines = declineUpdate(state.declined_tasks, state.consecutive_declines, declined, maxConsecutiveDeclines);
  state.declined_tasks = declines.declined_tasks;
  state.consecutive_declines = declines.consecutive_declines;
  const aside: SetAsideEntry | null = outcome.setAside === undefined ? null : {ticket: ticket ?? 'no ticket', reason: outcome.setAside, iteration, footprint, kind, ...(outcome.ciNotStartedPr === undefined ? {} : {ciPr: outcome.ciNotStartedPr})};
  const head = aside?.kind === 'shared' ? remoteBaseHead(ctx) : null;
  if (aside && head) aside.base = head;
  const asides = setAsideUpdate(state.set_aside_tasks, state.consecutive_set_asides, aside, outcome.merged, maxSetAside);
  state.set_aside_tasks = asides.set_aside_tasks;
  state.consecutive_set_asides = asides.consecutive_set_asides;
  ctx.store.save(state);
  ctx.backlog.avoid(avoidedFootprints(state.set_aside_tasks), avoidedTickets(state.set_aside_tasks));

  if (outcome.merged && outcome.result === 'success') ctx.afterMerge?.(iteration, ticket);

  if (aside) {
    ctx.logger.log('WARN', `Iteration ${iteration} set ${aside.ticket} aside: ${aside.reason.split('\n')[0]}`);
    ctx.emit('set_aside', iteration, ticket, aside.reason);
    handToOwnerOnStop(ctx, ticket, aside.reason, outcome.conflictStop, outcome.keptWork === true, outcome.ciNotStartedPr !== undefined);
    rememberTicket(ctx, aside.ticket);
  }

  if (outcome.ownerReviewPr !== undefined) handToOwner(ctx, iteration, ticket, outcome.ownerReviewPr, outcome.alreadyWithOwner === true);

  if (newlyWaiting && outcome.waitingPr) {
    ctx.emit('waiting_for_verify', iteration, ticket, `PR #${outcome.waitingPr.number}`, outcome.waitingPr.head === null ? undefined : {head: outcome.waitingPr.head});
  }

  if (outcome.status === 'timeout') {
    ctx.emit('timed_out', iteration, ticket, outcome.error);
  }

  if (outcome.halt) {
    ctx.halt(outcome.halt, outcome.haltKind);
  } else if (declines.halt) {
    ctx.logger.log('ERROR', declines.halt);
    ctx.halt(declines.halt);
  } else if (asides.halt) {
    ctx.logger.log('ERROR', asides.halt);
    ctx.halt(asides.halt);
  } else if (stall.stalled) {
    const reason = `Stalled: nothing merged in ${maxStallIterations} iterations`;
    ctx.logger.log('ERROR', reason);
    ctx.halt(reason, 'stalled');
  } else if (!outcome.merged && !handedOver && !newlyWaiting && !inFixRound && countStall) {
    ctx.logger.log('WARN', `Nothing merged (stall ${stall.stall_count}/${maxStallIterations})`);
  }

  return outcome.result === 'success';
}

/**
 * An iteration still marked running when no live runner holds the lock was
 * left open by a runner that died. Its outcome is decided from git, as a
 * finished run's is, instead of re-running its ticket blindly.
 */
export function closeOrphan(ctx: IterationContext): void {
  const state = ctx.store.load();
  if (state.status !== 'running') return;
  const iteration = state.iteration;
  // Every run the dead runner had in flight is closed out, not just the first.
  const runs: Array<InFlightRun | undefined> = state.in_flight.length > 0 ? [...state.in_flight] : [undefined];
  for (const run of runs) closeRun(ctx, iteration, run);
  ctx.publishStatus?.();
}

function closeRun(ctx: IterationContext, iteration: number, run: InFlightRun | undefined): void {
  const ticket = run?.ticket ?? null;
  const base = ctx.config.base_branch;
  ctx.logger.log('WARN', `Iteration ${iteration} was left open by a dead runner; closing it out`);

  // Without a snapshot nothing is known about the run's start, so only the
  // current branch and its PR can speak.
  const snapshot = run?.snapshot ?? {baseSha: '', reflogLength: Number.MAX_SAFE_INTEGER};
  const gather = (): GitRunFacts => factsOfOrphan(ctx, ticket, base, snapshot);
  let gitFacts = gather();
  const taken = ticketFromBranch(gitFacts.branch);
  const held = taken && ctx.backlog.has(taken) ? taken : ticket;
  const backlogCompleted = held !== null && ctx.backlog.isCompleted(held);
  if (backlogCompleted && !gitFacts.merged) gitFacts = lookAgain(ctx.gitRunner, base, held, closingPrOf(ctx.tracker), gather, ctx.config.required_checks);
  const outcome = decideOutcome({
    ...gitFacts,
    infraError: null,
    conflict: null,
    ticket: held,
    enginePick: ticket,
    declined: null,
    claim: null,
    stopReason: null,
    exitCode: -1,
    signal: null,
    timedOut: false,
    timeoutMinutes: ctx.config.limits.timeoutMinutes,
    baseBranch: base,
    backlogCompleted,
    unclean: gitFacts.merged ? verify(ctx) : null,
    verdict: verdictOf(ctx, gitFacts.pr),
  });
  ctx.emit('runner_gone', iteration, held, outcome.error ?? outcome.warning);
  settle(ctx, run?.session_id ?? '', iteration, held, backlogCompleted, outcome, false);
}

/**
 * A run that worked in a worktree is read from that worktree. One whose
 * worktree is gone, but whose snapshot was taken for a worktree (no base SHA),
 * has the ticket's own branch and no reflog to read: the main checkout's
 * reflog holds other tickets' branches.
 */
function factsOfOrphan(ctx: IterationContext, ticket: string | null, base: string, snapshot: RunSnapshot): GitRunFacts {
  if (ticket !== null && validTicket(ticket)) {
    const path = worktreePath(join(ctx.projectRoot, ctx.config.paths.state, '..'), ticket);
    if (existsSync(path)) return gatherFacts(inWorktree(ctx.gitRunner, path), base, snapshot, undefined, closingPrOf(ctx.tracker), pickOf(ctx, ticket), ctx.config.required_checks);
    if (snapshot.baseSha === '' && snapshot.reflogLength !== Number.MAX_SAFE_INTEGER) return gatherFacts(ctx.gitRunner, base, snapshot, ticketBranch(ticket), closingPrOf(ctx.tracker), undefined, ctx.config.required_checks);
  }
  return gatherFacts(ctx.gitRunner, base, snapshot, undefined, closingPrOf(ctx.tracker), pickOf(ctx, ticket), ctx.config.required_checks);
}

/** The decision the engine recorded for the head of the run's PR; null when there is no PR or no verdict for its head. */
function verdictOf(ctx: IterationContext, pr: PrFact | null): Decision | null {
  if (!pr) return null;
  return recordedDecision(engineVerdicts(verdictsHome(ctx.gitRunner, ctx.projectRoot), pr.number), pr.head, pr.verify_passed === true);
}

/** Whether a run's uncommitted work is kept: not when it merged, and not when its branch is dropped for a conflict. Pure. */
export function keepsWork(outcome: {merged: boolean; status: string}): boolean {
  return !outcome.merged && outcome.status !== 'conflict';
}
