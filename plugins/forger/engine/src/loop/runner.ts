/**
 * The outer loop: the single-runner lock, the halt, stall and failure limits
 * that decide whether another iteration starts, and the status and watch
 * displays. One iteration itself lives in `iteration.ts`. The agent spawn and
 * the git runner are handed in, so the loop can be driven in a test without a
 * real agent or repo.
 */

import {existsSync, mkdirSync, readdirSync, readFileSync} from 'fs';
import {join} from 'path';

import {backlogReader, forgerPath, resolveModel, type WorkloopConfig} from '../config';
import {followBase} from './base-follow';
import {describeBlocked, pick, schedule, startDecision, type Backlog, type FolderMap, type Schedulable, freeSlotLines, freeSlots, type FreeSlots} from '../backlog';
import {capturing, type AgentRunner, type CapturingRunner, type CommandRunner, type ProbeRunner, type StateStore, type Tracker} from '../ports';
import {openTracker} from '../tracker';
import {type AutomationState, currentTicket, LoopStore} from './state';
import {avoidedFootprints, markAnswered, avoidedTickets, answerCommands, describeWaiting, waitingOnOwner, carriedRun, type SetAsideEntry} from './aside';
import type {TrackerHalt} from './halt-tracker';
import {Logger, colors} from './logger';
import {LoopStatus} from './loop-status';
import {runDelivery} from './delivery';
import {driveTicket, type NotStarted} from './one-ticket/drive';
import {engineHash} from './engine-changed';
import {fileAccessReview} from './reviews/access-review-io';
import {ACCESS_REVIEW} from './reviews/access-review';
import {readReviewTemplate} from './reviews/schedule';
import {STRUCTURE_REVIEW} from './reviews/structure-review';
import {fileStructureReview, structureReviewDocument} from './reviews/structure-review-io';
import {fileStructureTickets} from './reviews/file-drafts';
import {RateLimitError, TrackerUnreachableError, backoffMs, rateLimitWaitMs, unreachableWaitMs} from './infra';
import type {StoredPlan} from '../pipeline';
import {type IterationContext, type Placement, closeOrphan, runIteration} from './iteration';
import {conflictAfterAttempt, folderMapFrom} from './parallel';
import {inWorktree} from './worktree';
import {sandboxCopyCommand} from './copy-command';
import {worktreeWorkspace, type WorkspaceSandbox} from './worktree-workspace';
import {pidAlive, RunnerLock} from './lock';
import {releaseCiHeld} from './ci-start';
import {issueNumber} from './decline';
import {NEEDS_HUMAN_LABEL} from './handover-io';
import {gcVerifyCheckouts} from './scratch';
import {loopRootOf} from './verdict-store';
import {draftAcceptanceRule} from './criteria';
import {criterionOptions, refuseUncheckable} from './ticket-check';
import {repoTree} from './ticket-size';
import {eventLine, parseAllEvents, terminalEvent, type EventExtra, type EventKind, type TerminalEventKind} from './events';
import {pathCleaner, publicHolder, type LeaseIdentity} from './machine-id';
import {UNCAUSED, type HaltClearWhy} from './halt-clear';
import {appendSchedule} from './schedule-log';
import {fits, limitReason, msToNextDay, spentOn, utcDay} from './spend';
import {buildStatus, type StatusReport} from './status-report';
import type {OpenPrPorts} from './open-pr';
import type {PhaseClock} from './phases';

/** Who the engine is when it holds the cross-machine lease (ADR 0015). */
export interface LeaseSettings extends Omit<LeaseIdentity, 'oldHost'>, Partial<Pick<LeaseIdentity, 'oldHost'>> {
  ttlSeconds: number;
}

/** The lease lasts longer than the renewal timer and shorter than the run timeout. */
export const DEFAULT_LEASE_TTL_SECONDS = 15 * 60;

export interface RunnerDeps {
  /** Set when the state lives on the state branch: the runner then holds the lease while it runs. */
  lease?: LeaseSettings | undefined;
  /** The agent spawn; a runner built without one can report and watch, but refuses to run an iteration. */
  agent?: AgentRunner;
  /** Prepares and cleans up each worker's workspace; the git worktree when absent. */
  sandbox?: WorkspaceSandbox | undefined;
  gitRunner: CommandRunner;
  /** Runs a ticket's probes on the host; without one a ticket's probes are not run. */
  probeRunner?: ProbeRunner;
  /** Where state and events are kept. */
  stateStore: StateStore;
  /** The git runner that reports failures, for worktrees; defaults to the plain runner seen as one that never fails. */
  gitCapture?: CapturingRunner;
  /** The folder map the scheduling rule reads; defaults to the architecture map of the project. */
  folderMap?: FolderMap;
  uuid?: () => string;
  /** Liveness probe for the lock holder; defaults to a signal-0 check. */
  isAlive?: (pid: number) => boolean;
  pid?: number;
  /** Registers a handler for a stop signal; defaults to `process.on`. */
  onSignal?: (signal: 'SIGTERM' | 'SIGINT', handler: () => void) => void;
  /** Ends the process after a signal released the lease; defaults to `process.exit`. */
  exit?: (code: number) => void;
  /** Clock and wait, injectable so a rate-limit wait runs in a test without waiting. */
  now?: () => number;
  /** Calls a handler every `ms` until the returned function is called; defaults to `setInterval`. */
  repeat?: (handler: () => void, ms: number) => () => void;
  /** Where the log lines, the status and the watch display are written; the console when absent. */
  terminal?: Terminal | undefined;
  /** The `halted` label on the pinned loop issue; omitted when the tracker is not GitHub. */
  haltTracker?: TrackerHalt | undefined;
  /** Whether a live supervisor holds the loop, which the loop issue shows when no ticket is ready; absent, it says nothing about it. */
  supervised?: (() => boolean) | undefined;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  /** The pipeline plan for a ticket, stored with the run; a failure to resolve leaves the run without one. */
  resolvePlan?: ((ticket: string | null) => StoredPlan | null) | undefined;
  /** The plugin the engine runs from; workers get it as `FORGER_PLUGIN_ROOT`, which the committed gates name. */
  pluginRoot?: string | undefined;
  /** Where a worker started in `root` takes its commands from; omitted, a pick records none. */
  workerCommands?: (root: string) => 'engine' | 'other';
  /** Finds and finishes a picked ticket's open pull request before a worker starts. */
  openPr?: OpenPrPorts | undefined;
  /** The clock a run's phases are timed on; absent, the system's. */
  clock?: PhaseClock | undefined;
}

/** The limits a run of one named ticket holds to. */
export interface TicketLimits {
  /** The minutes a worker started now may run. */
  minutes: () => number;
  killGraceSeconds: number;
}

/** What a run of one named ticket did. */
export interface TicketRun {
  /** The iterations it ran, by number. */
  iterations: number[];
  /** How many events were recorded before it took the lease. */
  eventsBefore: number;
  withOwner: boolean;
  notStarted: NotStarted | null;
}

export interface Terminal {
  write: (text: string) => void;
  clear: () => void;
}

const consoleTerminal: Terminal = {write: text => console.log(text), clear: () => console.clear()};

const repeatEvery = (handler: () => void, ms: number): (() => void) => {
  const timer = setInterval(handler, ms);
  return () => clearInterval(timer);
};

/** How often a parallel loop looks for a finished worker or a HALT when none has finished. */
const PARALLEL_POLL_MS = 1000;

/** The folder map from the project's architecture map; empty when there is none. */
function loadFolderMap(projectRoot: string): FolderMap {
  let architecture: {modules?: {paths?: string[]}} | null = null;
  try {
    architecture = JSON.parse(readFileSync(forgerPath(projectRoot, '.forger/architecture.json'), 'utf-8'));
  } catch {
    architecture = null;
  }
  return folderMapFrom(architecture, root => {
    try {
      return readdirSync(join(projectRoot, root), {withFileTypes: true})
        .filter(e => e.isDirectory())
        .map(e => e.name);
    } catch {
      return [];
    }
  });
}

/** How often a loop held by the daily limit looks for a HALT. */
const DAY_POLL_MS = 60_000;

/** Watch redraws often; the backlog behind it is re-read only every this many redraws. */
export const WATCH_BACKLOG_EVERY = 30;

/** The wait for the tracker reached its bound with no answer. */
class UnreachableGiveUp extends Error {
  constructor(what: string, error: string) {
    super(`${what} could not be reached for the whole wait: ${error}`);
  }
}

/** A halt or a lost lease ended the wait for a backlog that still could not be read. */
class StoppedWaiting extends Error {}

export class AutomationRunner {
  private continuous = false;
  private logger: Logger;
  private store: LoopStore;
  private status: LoopStatus;
  private stateStore: StateStore;
  private outputDir: string;
  private gitRunner: CommandRunner;
  private agent: AgentRunner;
  /** Aborted when the engine is stopped by a signal, so each worker's process group is ended. */
  private stopWorkers = new AbortController();
  private liveWorkers = new Set<Promise<unknown>>();
  private sandbox: WorkspaceSandbox;
  private uuid: () => string;
  private lock: RunnerLock;
  private isAliveFn: (pid: number) => boolean;
  private scheduleFile: string;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private iteration: IterationContext;
  private gitCapture: CapturingRunner;
  private tracker: Tracker;
  private folderMap: FolderMap | undefined;
  private leaseSettings: LeaseSettings | undefined;
  private leaseLost = false;
  private pluginRoot: string | undefined;
  /** The terminal event that ended the run without an answer from the tracker or the lease; null when the run ended on its own. */
  endedBy: TerminalEventKind | null = null;
  private stopLeaseTimer: (() => void) | undefined;
  private repeat: (handler: () => void, ms: number) => () => void;
  private terminal: Terminal;
  private released = false;
  private onSignal: (signal: 'SIGTERM' | 'SIGINT', handler: () => void) => void;
  private exit: (code: number) => void;

  constructor(
    private projectRoot: string,
    private config: WorkloopConfig,
    private backlog: Backlog,
    deps: RunnerDeps
  ) {
    const p = (rel: string): string => join(projectRoot, rel);
    this.terminal = deps.terminal ?? consoleTerminal;
    this.repeat = deps.repeat ?? repeatEvery;
    this.logger = new Logger(p(config.paths.log), line => this.terminal.write(line));
    this.stateStore = deps.stateStore;
    this.store = new LoopStore(this.stateStore, p(config.paths.halt), deps.haltTracker ?? null);
    this.outputDir = p(config.paths.output);
    this.scheduleFile = join(p(config.paths.output), 'schedule-decisions.jsonl');
    this.isAliveFn = deps.isAlive ?? pidAlive;
    this.lock = new RunnerLock(p(config.paths.lock), deps.pid, this.isAliveFn, deps.pluginRoot);

    this.gitRunner = deps.gitRunner;
    this.gitCapture = deps.gitCapture ?? capturing(deps.gitRunner);
    this.tracker = openTracker(config, this.gitRunner, this.gitCapture, pathCleaner(projectRoot));
    this.folderMap = deps.folderMap;
    this.leaseSettings = deps.lease;
    this.pluginRoot = deps.pluginRoot;
    this.onSignal = deps.onSignal ?? ((signal, handler) => void process.on(signal, handler));
    this.exit = deps.exit ?? (code => process.exit(code));
    this.sandbox = deps.sandbox ?? worktreeWorkspace(this.gitCapture);
    this.agent = this.trackingAgent(deps.agent ?? {run: () => Promise.reject(new Error('no agent runner was given to this runner'))});
    this.uuid = deps.uuid ?? (() => crypto.randomUUID());
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));

    this.status = new LoopStatus({
      tracker: deps.haltTracker,
      config,
      store: this.store,
      stateStore: this.stateStore,
      supervised: deps.supervised,
      now: () => this.now(),
      sleep: ms => this.sleep(ms),
      warn: message => this.logger.log('WARN', message),
    });

    if (!existsSync(this.outputDir)) mkdirSync(this.outputDir, {recursive: true});

    this.iteration = {
      projectRoot,
      config,
      backlog,
      store: this.store,
      logger: this.logger,
      outputDir: this.outputDir,
      gitRunner: this.gitRunner,
      tracker: this.tracker,
      agent: this.agent,
      uuid: this.uuid,
      sleep: ms => this.sleep(ms),
      refreshBacklog: () => this.refreshBacklog(),
      emit: (kind, iteration, ticket, reason, extra) => this.emit(kind, iteration, ticket, reason, extra),
      halt: (reason, kind) => this.halt(reason, kind),
      publishStatus: () => this.status.publish(),
      afterMerge: (iteration, ticket) => {
        // Before the delivery, which can take long.
        this.status.publish();
        this.fileDraftedTickets(iteration, ticket);
        this.fileReviews(iteration);
        this.deliver(iteration, ticket);
      },
      events: () => parseAllEvents(this.stateStore.readEvents()),
      resolvePlan: deps.resolvePlan,
      probeRunner: deps.probeRunner,
      pluginRoot: deps.pluginRoot,
      workerCommands: deps.workerCommands,
      openPr: deps.openPr,
      workerLeavesHost: this.sandbox.inside !== undefined,
      clock: deps.clock,
    };
  }

  getRemainingTasks(): number {
    return this.backlog.remaining();
  }

  getWorkableCount(): number {
    return this.backlog.workableCount();
  }

  getNextTaskName(): string | null {
    return this.backlog.next();
  }

  /**
   * Re-read the backlog, waiting out a tracker rate limit or outage instead of
   * failing: it is the platform's, so it is never charged to a ticket. A
   * continuous run retries every other failed read too, with no bound.
   */
  async refreshBacklog(): Promise<void> {
    const waits = this.unreachableWaits();
    let failures = 0;
    while (true) {
      try {
        this.backlog.refresh();
        return;
      } catch (e) {
        if (!(e instanceof RateLimitError)) {
          if (this.continuous) await this.retryRefresh(failures++, e as Error);
          else if (e instanceof TrackerUnreachableError) await waits.next('the tracker', e.message);
          else throw e;
          continue;
        }
        const wait = rateLimitWaitMs(e.window, this.now());
        this.logger.log('WARN', `${e.message}; waiting ${Math.ceil(wait / 1000)}s`);
        await this.sleep(wait);
      }
    }
  }

  /** The wait after failed read `attempt` of a continuous run, which only a halt or a lost lease ends. */
  private async retryRefresh(attempt: number, error: Error): Promise<void> {
    if (this.leaseLost || this.store.isHalted()) throw new StoppedWaiting(error.message);
    if (attempt === 0) this.emitSafely('waiting', `the backlog could not be read: ${error.message}`);
    const wait = backoffMs(attempt);
    this.logger.log('WARN', `Backlog read ${attempt + 1} failed: ${error.message}; waiting ${Math.ceil(wait / 1000)}s`);
    await this.sleep(wait);
  }

  /**
   * The waits of one stretch of an unreachable tracker or state branch: one
   * `waiting` event when it begins, and a give-up once the bound is reached.
   * A wait is the platform's, so it is never charged to a ticket.
   */
  private unreachableWaits(sleep: (ms: number) => Promise<void> = this.sleep): {next: (what: string, error: string) => Promise<void>} {
    let attempt = 0;
    return {
      next: async (what, error) => {
        const wait = unreachableWaitMs(attempt);
        if (wait === null) throw new UnreachableGiveUp(what, error);
        if (attempt++ === 0) this.emitSafely('waiting', `${what} could not be reached: ${error}`);
        this.logger.log('WARN', `${error}; waiting ${Math.ceil(wait / 1000)}s`);
        await sleep(wait);
      },
    };
  }

  /** An event whose own write may fail for the same reason the run is in trouble. */
  private emitSafely(kind: EventKind, reason: string): void {
    try {
      this.emit(kind, this.store.load().iteration, null, reason);
    } catch (e) {
      this.logger.log('WARN', `Could not write the ${kind} event: ${(e as Error).message}`);
    }
  }

  /** Takes workable tickets whose criteria cannot be checked out of the queue before a pick. GitHub only: a local ticket has no text. */
  async refuseUncheckable(): Promise<void> {
    if (this.tracker.queue !== 'tracker') return;
    const tickets = this.backlog.candidates().map(c => ({id: c.id, body: this.backlog.body(c.id), effort: this.backlog.effort(c.id)}));
    const target = {intakeLabel: this.config.tracker.label, backlogFile: join(this.projectRoot, this.config.paths.backlog)};
    const {refused, errors} = refuseUncheckable(this.tracker, target, tickets, {
      ...criterionOptions(this.projectRoot, this.config),
      tree: repoTree(this.projectRoot, this.gitRunner),
      search: this.gitCapture,
    });
    for (const r of refused) this.logger.log('WARN', `Refused ${r.ticket}: ${r.problems.join('; ')}`);
    for (const e of errors) this.logger.log('ERROR', `Could not refuse ${e}`);
    if (refused.length > 0) await this.refreshBacklog();
  }

  private emit(kind: EventKind, iteration: number, ticket: string | null, reason: string | null, extra: EventExtra = {}): void {
    const now = new Date(this.now());
    this.stateStore.appendEvent(eventLine(terminalEvent(kind, iteration, ticket, reason, now, extra)), now);
  }

  /** Files each periodic review that is due. Best effort: a tracker or config failure never fails the iteration. */
  private fileReviews(iteration: number): void {
    if (this.tracker.queue !== 'tracker') return;
    const kinds = [
      {kind: STRUCTURE_REVIEW, file: fileStructureReview},
      {kind: ACCESS_REVIEW, file: fileAccessReview},
    ];
    for (const {kind, file} of kinds) {
      try {
        const template = readReviewTemplate(this.projectRoot, kind);
        if (template === null) continue;
        const reason = file(this.projectRoot, this.tracker, this.config.tracker.label, this.stateStore.readEvents(), template, held => {
          this.logger.log('INFO', held);
          this.emit('structure_review_held', iteration, null, held);
        });
        if (reason !== null) this.emit(kind.filedEvent, iteration, null, reason);
      } catch (e) {
        this.logger.log('WARN', `Could not check whether a ${kind.label} is due: ${(e as Error).message}`);
      }
    }
  }

  /** Files what a merged structure review drafted. Best effort, as the reviews are. */
  private fileDraftedTickets(iteration: number, ticket: string | null): void {
    try {
      const deps = {
        tracker: this.tracker,
        run: this.gitCapture,
        base: this.config.base_branch,
        intakeLabel: this.config.tracker.label,
        acceptance: draftAcceptanceRule(criterionOptions(this.projectRoot, this.config)),
        document: () => structureReviewDocument(this.projectRoot),
      };
      const done = fileStructureTickets(deps, ticket, parseAllEvents(this.stateStore.readEvents()));
      if (done === null) return;
      this.logger.log('INFO', done.reason);
      this.emit('structure_tickets_filed', iteration, ticket, done.reason, {filed: done.filed, ...(done.unfiled ? {unfiled: true} : {})});
    } catch (e) {
      this.logger.log('WARN', `Could not file the drafted tickets of ${ticket}: ${(e as Error).message}`);
    }
  }

  /** Runs the delivery pack's plan for the ticket that just merged. Best effort: a delivery that cannot run never fails the iteration. */
  private deliver(iteration: number, ticket: string | null): void {
    const probe = this.iteration.probeRunner;
    if (probe === undefined) return;
    try {
      runDelivery({
        projectRoot: this.projectRoot,
        base: this.config.base_branch,
        intakeLabel: this.config.tracker.label,
        run: this.gitRunner,
        tracker: this.tracker,
        probe,
        iteration,
        ticket,
        emit: (kind, it, t, reason) => this.emit(kind, it, t, reason),
        halt: reason => this.halt(reason),
        warn: message => this.logger.log('WARN', message),
      });
    } catch (e) {
      this.logger.log('WARN', `Delivery could not run: ${(e as Error).message}`);
    }
  }

  halt(reason: string, kind: TerminalEventKind = 'halted'): void {
    this.store.writeHalt(reason);
    this.logger.log('WARN', `Created HALT file: ${reason}`);
    const state = this.store.load();
    state.status = 'halted';
    state.last_error = reason;
    this.store.save(state);
    this.status.publish();
    this.emit(kind, state.iteration, currentTicket(state), reason);
  }

  /** Ends a halt the engine recovered by itself; the event says why, not that a person cleared it. */
  recoverHalt(detail: string): void {
    this.clearHalt('recovered', detail);
  }

  clearHalt(kind: 'halt_cleared' | 'recovered' = 'halt_cleared', detail: string | null = null, why: HaltClearWhy = UNCAUSED, decision: string | null = null): void {
    const before = this.store.load();
    const wasHalted = this.store.isHalted() || before.status === 'halted';
    if (this.store.isHalted()) {
      this.store.clearHalt();
      this.logger.log('INFO', 'Cleared HALT file');
    }
    if (wasHalted) {
      const extra = kind === 'halt_cleared' ? {cause: why.cause, not_a_defect: why.notADefect, ...(decision === null ? {} : {decision})} : {};
      this.emit(kind, before.iteration, currentTicket(before), detail ?? before.last_error, extra);
    }
    // The counters that tripped the halt would trip it again on the first
    // iteration after the human has fixed the cause.
    const state = this.store.load();
    if (state.status === 'halted') state.status = 'ready';
    state.consecutive_failures = 0;
    state.consecutive_set_asides = 0;
    state.stall_count = 0;
    this.store.save(state);
    this.status.publish();
  }

  resetState(): void {
    this.store.reset();
    this.logger.log('INFO', 'State reset complete');
  }

  runIteration(iteration: number, countStall = true, placement?: Placement): Promise<boolean> {
    this.status.busy();
    return runIteration(this.iteration, iteration, countStall, placement);
  }

  /**
   * An iteration still marked running when no live runner holds the lock was
   * left open by a runner that died; it is settled from git, not re-run.
   */
  closeOrphan(): void {
    closeOrphan(this.iteration);
  }

  /**
   * Closes out what a dead runner left behind, without starting a run: its
   * open runs are settled from git and the tracker, and a lock naming a dead
   * pid is cleared. Nothing happens while a runner or any run's pid is alive.
   * Returns one line per entry cleared.
   */
  reconcile(): string[] {
    if (this.lock.liveHolder() !== null) return [];
    const cleared: string[] = [];
    const before = this.store.load();
    const held = before.in_flight.some(r => r.pid !== null && this.isAliveFn(r.pid));
    if (!held && before.status === 'running') {
      this.closeOrphan();
      const after = this.store.load();
      const runs = before.in_flight.length > 0 ? before.in_flight.map(r => r.ticket) : [null];
      for (const t of runs) {
        const merged = t !== null && after.completed_tasks.includes(t);
        cleared.push(`${t ?? 'an iteration with no ticket'}: closed out as ${merged ? 'merged' : 'interrupted'}; its runner is gone`);
      }
    }
    const stale = this.lock.clearStale();
    if (stale !== undefined) cleared.push(`runner lock: cleared, ${stale === null ? 'it named no pid' : `pid ${stale} is dead`}`);
    return cleared;
  }

  /** One attempt at the lease: ok, held by another engine, or lost to a state branch that cannot be written. */
  private tryClaim(): {ok: true} | {ok: false; reason: 'held' | 'lost'; text: string} {
    const settings = this.leaseSettings;
    if (!settings) return {ok: true};
    const claim = this.stateStore.claimLease({...settings, now: new Date(this.now()), isAlive: this.isAliveFn});
    if (claim.ok) {
      if (claim.action === 'takeover') {
        const reason = `took over the lease from ${publicHolder(claim.previousHolder)}`;
        this.logger.log('WARN', reason);
        this.emit('lease_takeover', this.store.load().iteration, null, reason);
      }
      return {ok: true};
    }
    return claim.reason === 'held'
      ? {ok: false, reason: 'held', text: `held by ${publicHolder(claim.holder)} until ${claim.expiresAt}`}
      : {ok: false, reason: 'lost', text: 'the state branch could not be written'};
  }

  /**
   * Takes, renews or takes over the lease. A claim that is lost is tried again
   * with the waits of an unreachable tracker; nothing runs meanwhile. A lease
   * another engine holds ends the run at once. False when the run must end.
   */
  private async claimLease(quietWhenHeld = false): Promise<boolean> {
    const waits = this.unreachableWaits();
    while (true) {
      const claim = this.tryClaim();
      if (claim.ok) return true;
      if (claim.reason === 'held') {
        this.leaseLost = true;
        this.logger.log('ERROR', `The loop lease is ${claim.text}. Not running.`);
        if (quietWhenHeld) this.endedBy = 'lease_held';
        else this.endRun('lease_held', `the loop lease is ${claim.text}`);
        return false;
      }
      try {
        await waits.next('the state branch', 'Lost the loop lease: the state branch could not be written. Not running without it');
      } catch (e) {
        if (!(e instanceof UnreachableGiveUp)) throw e;
        this.leaseLost = true;
        this.endRun('unreachable', e.message);
        return false;
      }
    }
  }

  /** The run ends with a terminal event the watcher wakes on, and a status other than 0. */
  private endRun(kind: TerminalEventKind, reason: string): void {
    this.endedBy = kind;
    this.emitSafely(kind, reason);
  }

  /** The renewal at the top of an iteration; false when the loop must stop. */
  private async leaseHeld(): Promise<boolean> {
    return !this.leaseLost && (await this.claimLease());
  }

  /** Takes the engine's content hash once, at start, so a guard can tell a plain copy that was edited since. */
  private recordEngineHash(): void {
    if (!this.pluginRoot) return;
    try {
      const state = this.store.load();
      state.engine_hash = engineHash(this.pluginRoot);
      this.store.save(state);
    } catch (e) {
      this.logger.log('WARN', `The engine's hash was not recorded: ${(e as Error).message}`);
    }
  }

  /**
   * Runs the loop. Returns false without doing anything when a live runner
   * already holds the lock, or another engine holds the lease.
   */
  async run(iterations = 1, continuous = false): Promise<boolean> {
    this.continuous = continuous;
    return this.holding(async () => {
      if (this.config.parallelism > 1) await this.loopParallel(iterations, continuous);
      else await this.loop(iterations, continuous);
    });
  }

  /**
   * Builds `ticket` and no other, in a worktree of its own, so what a worker
   * leaves uncommitted is pushed with its branch. A lease another engine holds
   * ends the run with nothing written.
   */
  async runTicket(ticket: string, limits: TicketLimits): Promise<TicketRun> {
    const done: TicketRun = {iterations: [], eventsBefore: 0, withOwner: false, notStarted: null};
    await this.holding(async () => {
      done.eventsBefore = parseAllEvents(this.stateStore.readEvents()).length;
      this.resumeIfLabelCleared();
      const initial = this.store.load();
      initial.stall_count = 0;
      this.startRunAside(initial);
      this.store.save(initial);
      await this.followBase();
      await this.refuseUncheckable();
      const abort = new AbortController();
      done.notStarted = await driveTicket(
        {
          held: () => this.leaseHeld(),
          halted: () => this.store.isHalted() || this.store.load().status === 'halted',
          workable: () => this.backlog.candidates().some(c => c.id === ticket),
          fits: () => this.fitsToday(ticket),
          minutes: limits.minutes,
          run: async (round, timeoutMinutes) => {
            this.iteration.config = {...this.config, limits: {...this.config.limits, timeoutMinutes, killGraceSeconds: limits.killGraceSeconds}};
            const first = this.placeWorker(ticket, abort.signal);
            if (typeof first === 'string') return this.haltOnPlacement(first);
            const placed = 'unreachable' in first ? await this.placeAfterWait(ticket, first.unreachable, abort.signal) : first;
            if (placed === null) return;
            const number = this.store.load().iteration + 1;
            done.iterations.push(number);
            await this.runIteration(number, round > 0, placed);
            await this.refreshBacklog();
          },
          status: () => this.store.load().status,
        },
        this.config.limits.maxVerifyRounds + 2
      );
      done.withOwner = this.store.load().owner_review_tasks.includes(ticket);
    }, true);
    return done;
  }

  /** Runs `body` with the lease and the lock held, and frees both however it ends. */
  private async holding(body: () => Promise<void>, quietWhenHeld = false): Promise<boolean> {
    if (!(await this.claimLease(quietWhenHeld))) return false;
    const lock = this.lock.acquire();
    if (!lock.ok) {
      const msg = `Another runner (pid ${lock.holder}) is already running. Not starting a second one.`;
      this.logger.log('ERROR', msg);
      this.stateStore.releaseLease(this.leaseSettings?.self ?? '');
      return false;
    }
    if (lock.tookOver) {
      this.logger.log('WARN', `Took over a stale lock from dead runner (pid ${lock.tookOver})`);
    }
    if (this.leaseSettings) {
      // A long iteration outlives the TTL, so the lease is renewed on a timer as well.
      const every = Math.max(1000, (this.leaseSettings.ttlSeconds * 1000) / 3);
      this.stopLeaseTimer = this.repeat(() => {
        if (this.leaseLost) return;
        const claim = this.tryClaim();
        if (!claim.ok && claim.reason === 'held') {
          this.leaseLost = true;
          this.logger.log('ERROR', `The loop lease is ${claim.text}. Stopping.`);
        }
      }, every);
    }
    this.released = false;
    // A stopped service must not leave the lease to expire: the next start would be refused.
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      this.onSignal(signal, () => {
        const finish = (): void => {
          this.logger.log('WARN', `Stopped by ${signal}; releasing the lease and the lock`);
          const running = !this.released;
          this.releaseHeld();
          // After the release, so a watcher that starts an engine on this event is not refused.
          if (running) this.emitSafely('stopped', signal);
          this.exit(signal === 'SIGTERM' ? 143 : 130);
        };
        if (this.liveWorkers.size === 0) return finish();
        if (this.stopWorkers.signal.aborted) return;
        // A worker the engine leaves behind keeps running with nothing to stop it; the lock goes only once each has ended.
        this.logger.log('WARN', `Stopped by ${signal}; ending ${this.liveWorkers.size} running worker(s) after ${this.config.limits.killGraceSeconds}s`);
        this.stopWorkers.abort();
        void Promise.allSettled([...this.liveWorkers]).then(finish);
      });
    }
    this.recordEngineHash();
    this.sweepVerifyCheckouts();
    try {
      await this.refreshBacklog();
      this.closeOrphan();
      await body();
      return this.endedBy === null;
    } catch (e) {
      if (e instanceof UnreachableGiveUp) {
        this.endRun('unreachable', e.message);
        return false;
      }
      if (e instanceof StoppedWaiting) {
        this.logger.log('WARN', `Halted or lost the lease while the backlog could not be read: ${e.message}. Stopping.`);
        return this.endedBy === null;
      }
      this.emitSafely('runner_gone', (e as Error).message);
      throw e;
    } finally {
      this.releaseHeld();
      // After the release, so an engine started meanwhile is not refused; that one shows its own status.
      await this.status.finish(() => this.lock.liveHolder() !== null);
    }
  }

  /** A killed verify never drops its own checkout. Best effort: a sweep that fails never stops the run. */
  private sweepVerifyCheckouts(): void {
    try {
      const tmpDir = join(loopRootOf(this.gitRunner, this.projectRoot), this.config.paths.tmp);
      for (const line of gcVerifyCheckouts(this.gitRunner, tmpDir, {isAlive: this.isAliveFn}).removed) this.logger.log('INFO', `removed ${line.what}`);
    } catch (e) {
      this.logger.log('WARN', `The dead verify checkouts were not swept: ${(e as Error).message}`);
    }
  }

  /** The agent, with each run it starts counted and ended when the engine is stopped by a signal. */
  private trackingAgent(agent: AgentRunner): AgentRunner {
    const tracked = Object.create(agent) as AgentRunner;
    tracked.run = opts => {
      const abort = opts.abort ? AbortSignal.any([opts.abort, this.stopWorkers.signal]) : this.stopWorkers.signal;
      const run = agent.run({...opts, abort});
      this.liveWorkers.add(run);
      const forget = (): void => void this.liveWorkers.delete(run);
      run.then(forget, forget);
      return run;
    };
    return tracked;
  }

  /** Frees the lease and the lock once, whether the run ended or a signal stopped it. */
  private releaseHeld(): void {
    if (this.released) return;
    this.released = true;
    this.stopLeaseTimer?.();
    if (this.leaseSettings && !this.leaseLost) this.stateStore.releaseLease(this.leaseSettings.self);
    this.lock.release();
  }

  /** The owner removed the halted label: the persisted halt is over, with the counters that caused it. */
  private resumeIfLabelCleared(): void {
    if (this.store.hasTracker() && !this.store.isHalted() && this.store.load().status === 'halted') this.clearHalt();
  }

  /** A new run holds no ticket back; the tickets labelled needs-human stay out of the queue on their own. */
  private startRunAside(state: AutomationState): void {
    state.set_aside_tasks = carriedRun(state.set_aside_tasks, state.consecutive_set_asides);
    this.backlog.avoid([]);
  }

  /** Lets the pick take the set-aside tickets the owner has answered since; the backlog is read again for them. */
  private async releaseAnswered(): Promise<void> {
    const state = this.store.load();
    if (state.set_aside_tasks.every(e => e.answered)) return;
    const marked = markAnswered(state.set_aside_tasks, parseAllEvents(this.stateStore.readEvents()));
    if (marked !== null) await this.holdOnly(marked);
  }

  private waitsForCi(): boolean {
    return this.store.load().set_aside_tasks.some(e => e.ciPr !== undefined);
  }

  /** Lets the pick take the tickets set aside because CI never started, once it runs. */
  private async releaseCiRuns(): Promise<void> {
    const held = await releaseCiHeld(this.store.load().set_aside_tasks, {run: this.gitRunner, sleep: ms => this.sleep(ms), requeue: ticket => this.requeue(ticket), warn: message => this.logger.log('WARN', message)});
    if (held === null) return;
    const {iteration} = this.store.load();
    for (const ticket of held.released) {
      this.logger.log('INFO', `CI runs again; ${ticket} is back in the queue`);
      this.emit('answered', iteration, ticket, 'CI runs again');
    }
    await this.holdOnly(held.entries);
  }

  private async holdOnly(entries: SetAsideEntry[]): Promise<void> {
    const state = this.store.load();
    state.set_aside_tasks = entries;
    this.store.save(state);
    this.backlog.avoid(avoidedFootprints(entries), avoidedTickets(entries));
    await this.refreshBacklog();
  }

  /** Undoes the hand-over. A ticket the owner took back is left as they put it. */
  private requeue(ticket: string): boolean {
    const issue = issueNumber(ticket);
    if (issue === null || this.tracker.queue !== 'tracker') return true;
    try {
      if (!this.tracker.labels(issue).includes(NEEDS_HUMAN_LABEL)) return true;
      for (const write of answerCommands(issue, this.config.tracker.label)) this.tracker.apply(write);
      return true;
    } catch (e) {
      this.logger.log('WARN', `${ticket} stays set aside: ${(e as Error).message}`);
      return false;
    }
  }

  private async loop(iterations: number, continuous: boolean): Promise<void> {
    this.resumeIfLabelCleared();
    if (this.store.isHalted()) {
      this.logger.log('ERROR', 'Automation is HALTED. Run "resume" to continue.');
      this.showStatus();
      return;
    }
    const initial = this.store.load();
    if (initial.status === 'halted') {
      this.logger.log('ERROR', 'Automation status is halted. Run "resume" to continue.');
      this.showStatus();
      return;
    }

    initial.stall_count = 0;
    this.startRunAside(initial);
    this.store.save(initial);

    let iteration = initial.iteration;
    const sessionStartIteration = iteration;
    this.logger.log(
      'INFO',
      `Starting automation (${continuous ? 'continuous' : `${iterations} iterations`})`
    );

    let completed = 0;
    const {maxConsecutiveFailures, pauseAfterFailure, pauseBetweenIterations} = this.config.limits;

    while (true) {
      iteration++;

      if (!(await this.leaseHeld())) break;
      if (this.store.isHalted()) {
        this.logger.log('WARN', 'HALT file detected. Stopping.');
        break;
      }

      const iterationsThisSession = iteration - sessionStartIteration;
      if (!continuous && iterationsThisSession > iterations) {
        this.logger.log('INFO', `Completed ${iterations} iterations (limit reached)`);
        break;
      }

      await this.followBase();
      await this.releaseAnswered();
      if (this.waitsForCi()) await this.releaseCiRuns();
      await this.refuseUncheckable();
      const remaining = this.getRemainingTasks();

      const currentState = this.store.load();

      const decision = startDecision(this.backlog.report());
      if (decision === 'completed' && this.waiting().length === 0) {
        this.logger.log('SUCCESS', 'All tasks completed!');
        this.emit('completed', currentState.iteration, null, null);
        this.status.idle();
        break;
      }
      if (decision !== 'spawn') {
        this.endBlockedOnOwner(currentState.iteration);
        break;
      }

      if (currentState.consecutive_failures >= maxConsecutiveFailures) {
        this.halt(`Too many consecutive failures (${maxConsecutiveFailures})`, 'too_many_failures');
        break;
      }

      if (!this.fitsToday(this.backlog.next())) {
        if (!continuous) break;
        await this.waitForNextDay();
        iteration--;
        continue;
      }

      this.logger.log('INFO', `Remaining tasks: ${remaining}`);

      if (await this.runIteration(iteration, iterationsThisSession > 1)) {
        completed++;
      } else {
        await this.sleep(pauseAfterFailure);
      }

      if (continuous || iterationsThisSession < iterations) {
        await this.sleep(pauseBetweenIterations);
      }
    }

    this.logger.log('INFO', `Completed ${completed} iterations`);
    this.showStatus();
  }

  /** Before a pick: a ticket merged by anyone since the last one must not be picked. */
  private async followBase(): Promise<void> {
    const file = backlogReader(this.config) === 'file';
    const followed = followBase(this.gitRunner, this.config.base_branch, file ? this.config.paths.backlog : null, message => this.logger.log('WARN', message));
    this.backlog.markCompleted(followed.kind === 'stuck' ? followed.landed : []);
    if (followed.kind === 'moved' && file) await this.refreshBacklog();
  }

  /**
   * Whether the budget of a run on `ticket` fits what is left of the day's
   * limit. `starting` are the runs started beside it, whose budget is held until
   * their own record is in the events. The first refusal of a day is recorded.
   */
  private fitsToday(ticket: string | null, starting: {ticket: string; since: number}[] = []): boolean {
    const limit = this.config.limits.dailyBudget;
    if (limit === undefined) return true;
    const events = parseAllEvents(this.stateStore.readEvents());
    const day = utcDay(this.now());
    const unrecorded = starting.filter(s => !events.some(e => e.event === 'spend_started' && e.ticket === s.ticket && Date.parse(e.at) >= s.since));
    const spent = unrecorded.reduce((sum, s) => sum + this.backlog.tier(s.ticket).budget, spentOn(events, day));
    const {budget} = this.backlog.tier(ticket);
    if (fits(spent, budget, limit)) return true;
    if (!events.some(e => e.event === 'daily_limit' && e.at.startsWith(day))) {
      const reason = limitReason(spent, budget, limit);
      this.logger.log('WARN', reason);
      this.emit('daily_limit', this.store.load().iteration, ticket, reason);
    }
    return false;
  }

  /** Waits out the UTC day; a halt or a lost lease ends the wait. */
  private async waitForNextDay(): Promise<void> {
    const day = utcDay(this.now());
    this.status.idleUntil(this.now() + msToNextDay(this.now()));
    while (utcDay(this.now()) === day && !this.leaseLost && !this.store.isHalted()) {
      await this.sleep(Math.min(DAY_POLL_MS, msToNextDay(this.now())));
    }
    await this.refreshBacklog();
  }

  private waiting(): SetAsideEntry[] {
    return waitingOnOwner(this.store.load().set_aside_tasks, t => this.backlog.isCompleted(t));
  }

  /** Why the standing halt reads as it does, one text for the label and one for the file; for `recover`. */
  haltTexts(): string[] {
    return this.store.haltTexts();
  }

  /** The tickets set aside in the run, for `recover`. */
  setAsides(): SetAsideEntry[] {
    return this.store.load().set_aside_tasks;
  }

  /** Nothing is workable: end the run without a worker and without a HALT. */
  private endBlockedOnOwner(iteration: number): void {
    const blocked = this.backlog.blocked();
    const waiting = this.waiting();
    const reason = [waiting.length > 0 ? describeWaiting(waiting) : '', blocked.length > 0 || waiting.length === 0 ? describeBlocked(blocked) : ''].filter(s => s !== '').join('; ');
    this.logger.log('WARN', `Nothing workable; waiting on the owner: ${reason}`);
    this.emit('blocked_on_owner', iteration, null, reason);
    this.status.idle();
  }

  /** Appends each candidate/running pair the rule judges, once, for the measures. */
  private recordVerdicts(candidates: Schedulable[], running: Schedulable[], map: FolderMap, judged: Set<string>): void {
    for (const c of candidates) {
      for (const r of running) {
        const key = `${c.id}|${r.id}`;
        if (judged.has(key)) continue;
        judged.add(key);
        const v = schedule(c, r, map, {graph: this.backlog.graph()});
        appendSchedule(this.scheduleFile, {at: new Date(this.now()).toISOString(), ticket: c.id, other: r.id, verdict: v.verdict, reason: v.reason});
      }
    }
  }

  /** The worktree, git runner and clean-up for one worker started on `ticket`; else why there is none. */
  private placeWorker(ticket: string, abort: AbortSignal): Placement | {unreachable: string} | string {
    const stateDir = join(this.projectRoot, this.config.paths.state, '..');
    const o = {ticket, baseBranch: this.config.base_branch, stateDir};
    const made = this.sandbox.prepare(o);
    if (!made.ok) {
      const why = `worktree for ${ticket}: ${made.error}`;
      return made.unreachable ? {unreachable: why} : why;
    }
    const cwd = made.path;
    if (made.reused) this.logger.log('INFO', `Using the worktree already at ${cwd} for ${ticket}`);
    if (made.restarted) this.logger.log('INFO', `The branch of ${ticket} had no commit of its own: started again from ${this.config.base_branch}`);
    let keepFailed: string | null = null;
    const start = this.sandbox.start;
    return {
      ticket,
      cwd,
      gitRunner: inWorktree(this.gitRunner, cwd),
      abort,
      install: start ? sandboxCopyCommand({start: spec => start.call(this.sandbox, spec)}, {readOnly: false, timeoutMs: this.config.limits.timeoutMinutes * 60_000, graceMs: this.config.limits.killGraceSeconds * 1000}) : undefined,
      conflicts: () => conflictAfterAttempt(this.gitCapture, o),
      keepWork: () => {
        const kept = this.sandbox.keep?.(o) ?? {kept: false, error: null};
        if (kept.error) {
          keepFailed = kept.error;
          this.logger.log('WARN', `Could not keep the uncommitted work of ${ticket} on its branch: ${kept.error}; the worktree stays`);
        }
        return kept.kept && !kept.error;
      },
      finish: conflicted => {
        if (keepFailed && !conflicted) return;
        const failed = this.sandbox.cleanup(o, conflicted);
        if (failed) this.logger.log('WARN', `Could not remove the worktree for ${ticket}: ${failed}`);
      },
    };
  }

  /** The engine's own failure, not the ticket's: no count, one named halt. */
  private haltOnPlacement(why: string): void {
    const reason = `Infrastructure error (worktree): ${why}`;
    this.logger.log('ERROR', reason);
    this.halt(reason);
  }

  /**
   * Places a worker once the remote answers again, with the waits of an
   * unreachable tracker. Null when a halt, a lost lease or another failure
   * ends the wait. The waits are cut into polls, so a halt is seen within one.
   */
  private async placeAfterWait(ticket: string, error: string, abort: AbortSignal): Promise<Placement | null> {
    const over = (): boolean => abort.aborted || this.leaseLost || this.store.isHalted();
    const pause = async (ms: number): Promise<void> => {
      for (let left = ms; left > 0 && !over(); left -= PARALLEL_POLL_MS) await this.sleep(Math.min(left, PARALLEL_POLL_MS));
    };
    const waits = this.unreachableWaits(pause);
    for (let attempt = 0; ; attempt++) {
      if (!this.continuous) await waits.next('the remote', error);
      else {
        if (attempt === 0) this.emitSafely('waiting', `the remote could not be reached: ${error}`);
        const wait = backoffMs(attempt);
        this.logger.log('WARN', `${error}; waiting ${Math.ceil(wait / 1000)}s`);
        await pause(wait);
      }
      if (over()) return null;
      const placed = this.placeWorker(ticket, abort);
      if (typeof placed === 'string') {
        this.haltOnPlacement(placed);
        return null;
      }
      if (!('unreachable' in placed)) return placed;
      error = placed.unreachable;
    }
  }

  /**
   * The loop with workers side by side (ADR 0011): `pick` chooses the tickets
   * that may run together, each in its own worktree. One HALT stops new starts
   * and, after the kill grace, ends the workers still running; each worker
   * keeps its own timeout.
   */
  private async loopParallel(iterations: number, continuous: boolean): Promise<void> {
    this.resumeIfLabelCleared();
    if (this.store.isHalted()) {
      this.logger.log('ERROR', 'Automation is HALTED. Run "resume" to continue.');
      this.showStatus();
      return;
    }
    const initial = this.store.load();
    if (initial.status === 'halted') {
      this.logger.log('ERROR', 'Automation status is halted. Run "resume" to continue.');
      this.showStatus();
      return;
    }
    initial.stall_count = 0;
    this.startRunAside(initial);
    this.store.save(initial);

    const {parallelism} = this.config;
    const {maxConsecutiveFailures, pauseAfterFailure, killGraceSeconds} = this.config.limits;
    const map = (this.folderMap ??= loadFolderMap(this.projectRoot));
    this.logger.log('INFO', `Starting automation (${continuous ? 'continuous' : `${iterations} iterations`}, up to ${parallelism} workers)`);

    const abort = new AbortController();
    const judged = new Set<string>();
    const running = new Map<string, {done: Promise<void>; scheduled: Schedulable; since: number}>();
    // The day and worker count at which the daily limit last held a start back: neither changed, neither does the answer.
    let heldAt: string | null = null;
    const now = (): string => `${utcDay(this.now())}|${running.size}`;
    let iteration = initial.iteration;
    let started = 0;
    let completed = 0;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    let gaveUp: string | null = null;
    const start = (c: Schedulable): void => {
      started++;
      const since = this.now();
      const notFirst = started > 1;
      const first = this.placeWorker(c.id, abort.signal);
      if (typeof first === 'string') {
        this.haltOnPlacement(first);
        return;
      }
      const work = async (placed: Placement): Promise<void> => {
        // Numbered when it runs: a ticket that waited must not take a number below one already recorded.
        const number = ++iteration;
        if (await this.runIteration(number, notFirst, placed)) completed++;
        else await this.sleep(pauseAfterFailure);
      };
      const attempt =
        'unreachable' in first
          ? this.placeAfterWait(c.id, first.unreachable, abort.signal).then(placed => (placed ? work(placed) : undefined))
          : work(first);
      const done = attempt
        .catch(e => {
          if (e instanceof UnreachableGiveUp) gaveUp = e.message;
          else this.logger.log('ERROR', `Worker for ${c.id} failed: ${(e as Error).message}`);
        })
        .then(async () => {
          running.delete(c.id);
          await this.refreshBacklog();
        })
        // The loop sees the same halt on its next turn, and the other workers are still its to end.
        .catch(e => {
          if (!(e instanceof StoppedWaiting)) throw e;
        });
      running.set(c.id, {done, scheduled: c, since});
    };

    while (true) {
      if (!(await this.leaseHeld())) {
        if (running.size === 0) break;
        abort.abort();
      } else if (this.store.isHalted()) {
        if (running.size === 0) {
          this.logger.log('WARN', 'HALT file detected. Stopping.');
          break;
        }
        if (killTimer === undefined) {
          this.logger.log('WARN', `HALT file detected; ending ${running.size} running worker(s) after ${killGraceSeconds}s`);
          killTimer = setTimeout(() => abort.abort(), killGraceSeconds * 1000);
        }
      } else {
        if (running.size === 0) await this.followBase();
        await this.releaseAnswered();
        if (this.waitsForCi()) await this.releaseCiRuns();
        await this.refuseUncheckable();
        const state = this.store.load();
        const remaining = this.getRemainingTasks();
        if (remaining === 0 && running.size === 0 && this.waiting().length === 0) {
          this.logger.log('SUCCESS', 'All tasks completed!');
          this.emit('completed', state.iteration, null, null);
          this.status.idle();
          break;
        }
        if (state.consecutive_failures >= maxConsecutiveFailures) {
          this.halt(`Too many consecutive failures (${maxConsecutiveFailures})`, 'too_many_failures');
          continue;
        }
        if (gaveUp === null && heldAt !== now() && (continuous || started < iterations)) {
          heldAt = null;
          const together = [...running.values()].map(r => r.scheduled);
          const choose = (): Schedulable[] => {
            const candidates = this.backlog.candidates().filter(c => !running.has(c.id));
            this.recordVerdicts(candidates, together, map, judged);
            return pick(candidates, together, parallelism, map, {graph: this.backlog.graph()});
          };
          let chosen = choose();
          // Beside running workers the base is looked at only when a start is due, not on every poll.
          if (chosen.length > 0 && together.length > 0) {
            await this.followBase();
            chosen = choose();
          }
          for (const c of chosen.slice(0, continuous ? chosen.length : iterations - started)) {
            if (this.store.isHalted()) break;
            if (!this.fitsToday(c.id, [...running].map(([ticket, r]) => ({ticket, since: r.since})))) {
              heldAt = now();
              break;
            }
            start(c);
          }
          if (this.store.isHalted()) continue;
        }
        if (running.size === 0 && heldAt === now()) {
          if (!continuous) break;
          await this.waitForNextDay();
          continue;
        }
        if (running.size === 0 && gaveUp !== null) {
          this.endRun('unreachable', gaveUp);
          break;
        }
        if (running.size === 0 && (startDecision(this.backlog.report()) === 'blocked_on_owner' || (remaining === 0 && this.waiting().length > 0))) {
          this.endBlockedOnOwner(state.iteration);
          break;
        }
        if (running.size === 0) {
          const limitReached = started >= iterations && !continuous;
          this.logger.log('INFO', limitReached ? `Completed ${iterations} iterations (limit reached)` : 'No workable ticket to start');
          if (!limitReached) this.status.idle();
          break;
        }
      }
      await Promise.race([...[...running.values()].map(r => r.done), this.sleep(PARALLEL_POLL_MS)]);
    }
    clearTimeout(killTimer);
    this.logger.log('INFO', `Completed ${completed} iterations`);
    this.showStatus();
  }

  /** Re-reads the backlog on every WATCH_BACKLOG_EVERY-th redraw; the error, if the read failed. */
  watchRefresh(redraw: number): string | null {
    if (redraw % WATCH_BACKLOG_EVERY !== 0) return null;
    try {
      this.backlog.refresh();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  async watch(): Promise<void> {
    this.logger.log('INFO', 'Starting watch mode (Ctrl+C to stop)');

    const format = (state: AutomationState): string =>
      [
        '',
        '+-----------------------------------------+',
        '|            AUTOMATION STATUS            |',
        '+-----------------------------------------+',
        `| Status:      ${state.status.padEnd(26)}|`,
        `| Iteration:   ${String(state.iteration).padEnd(26)}|`,
        `| Completed:   ${String(state.completed_iterations).padEnd(26)}|`,
        `| Failed:      ${String(state.failed_iterations).padEnd(26)}|`,
        `| Remaining:   ${String(this.getRemainingTasks()).padEnd(26)}|`,
        `| Next:        ${(this.getNextTaskName() || 'none').slice(0, 26).padEnd(26)}|`,
        '+-----------------------------------------+',
      ].join('\n');

    const refresh = () => {
      this.terminal.clear();
      const state = this.store.load();
      this.terminal.write(format(state));
      if (state.last_error) {
        this.terminal.write(`\n${colors.red}Last error: ${state.last_error}${colors.reset}`);
      }
      if (state.completed_tasks.length > 0) {
        this.terminal.write(`\n${colors.green}Completed tasks:${colors.reset}`);
        for (const t of state.completed_tasks) this.terminal.write(`  - ${t}`);
      }
      this.terminal.write('\nPress Ctrl+C to exit');
    };

    let redraws = 0;
    const tick = () => {
      const unread = this.watchRefresh(++redraws);
      refresh();
      if (unread) this.terminal.write(`${colors.yellow}Backlog not refreshed: ${unread}${colors.reset}`);
    };

    refresh();
    const stop = this.repeat(tick, 2000);
    this.onSignal('SIGINT', () => {
      stop();
      this.terminal.write('\nExiting watch mode');
      this.exit(0);
    });
    await new Promise(() => {});
  }

  /** The folder the live runner's engine runs from, when it recorded one. */
  runningEngineFolder(): string | null {
    return this.lock.holderFolder();
  }

  statusReport(): StatusReport {
    const pid = this.lock.holder();
    return buildStatus({
      state: this.store.load(),
      isAlive: this.isAliveFn,
      runnerPid: pid,
      runnerAlive: this.lock.liveHolder() !== null,
      halted: this.store.isHalted(),
      remaining: this.getRemainingTasks(),
      workable: this.getWorkableCount(),
      next: this.getNextTaskName(),
      maxStallIterations: this.config.limits.maxStallIterations,
      maxConsecutiveFailures: this.config.limits.maxConsecutiveFailures,
      spendLimit: this.agent.spendLimit?.(this.modelsInPlay()) ?? 'none',
      freeSlots: this.freeSlotReport(),
    });
  }

  /** Null unless a live engine has a worker running and may run more. */
  private freeSlotReport(): FreeSlots | null {
    const {parallelism, limits} = this.config;
    if (parallelism <= 1 || this.lock.liveHolder() === null || this.store.isHalted()) return null;
    const state = this.store.load();
    const live = state.in_flight.flatMap(r => (r.ticket !== null && (r.pid === null || this.isAliveFn(r.pid)) ? [r.ticket] : []));
    if (live.length === 0) return null;
    const candidates = this.backlog.candidates();
    const events = parseAllEvents(this.stateStore.readEvents());
    const spent = spentOn(events, utcDay(this.now()));
    return freeSlots({
      candidates,
      running: live.map(id => candidates.find(c => c.id === id) ?? {id, footprint: this.backlog.footprint(id)}),
      parallelism,
      map: (this.folderMap ??= loadFolderMap(this.projectRoot)),
      options: {graph: this.backlog.graph()},
      setAside: {tickets: avoidedTickets(state.set_aside_tasks), footprints: avoidedFootprints(state.set_aside_tasks)},
      ...(limits.dailyBudget === undefined ? {} : {affordable: (ticket: string) => fits(spent, this.backlog.tier(ticket).budget, limits.dailyBudget as number)}),
    });
  }

  private modelsInPlay(): string[] {
    const tiers = [...Object.values(this.config.model_by_priority), ...(this.config.verifier ? [this.config.verifier] : [])];
    return [...new Set(tiers.map(t => resolveModel(t.model, this.config.models)))];
  }

  showStatus(): void {
    const state = this.store.load();
    const remaining = this.getRemainingTasks();
    const halted = this.store.isHalted() || state.status === 'halted';
    const maxStall = this.config.limits.maxStallIterations;

    this.terminal.write('\n=== Automation Status ===');
    if (halted) this.terminal.write(`${colors.red}*** HALTED ***${colors.reset}`);
    const holder = this.lock.holder();
    const live = this.lock.liveHolder() !== null;
    this.terminal.write(`Runner: ${holder === null ? 'none' : `pid ${holder} (${live ? 'alive' : 'dead'})`}`);
    this.terminal.write(`Status: ${state.status}${state.status === 'running' && !live ? ' (no runner is alive)' : ''}`);
    this.terminal.write(`Iteration: ${state.iteration}`);
    this.terminal.write(`Completed: ${state.completed_iterations}`);
    this.terminal.write(`Failed: ${state.failed_iterations}`);
    this.terminal.write(`Consecutive failures: ${state.consecutive_failures}`);
    this.terminal.write(`Stall count: ${state.stall_count || 0}/${maxStall}`);
    this.terminal.write(`Remaining tasks: ${remaining} (${this.getWorkableCount()} workable now)`);
    this.terminal.write(`Next task: ${this.getNextTaskName() || 'none'}`);
    const slots = this.freeSlotReport();
    for (const line of slots === null ? [] : freeSlotLines(slots)) this.terminal.write(line);
    for (const run of state.in_flight) {
      const stale = run.pid !== null && !this.isAliveFn(run.pid);
      this.terminal.write(`In flight: ${run.ticket ?? 'no ticket'} (pid ${run.pid ?? 'unknown'})${stale ? ' - stale: its pid is dead; run `orient` to close it out' : ''}`);
    }
    for (const worker of this.statusReport().orphan_workers) {
      this.terminal.write(`${colors.yellow}Worker with no engine: ${worker.ticket ?? 'no ticket'} (pid ${worker.pid}) - end it with \`${worker.end_with}\`${colors.reset}`);
    }
    if (state.last_error) {
      this.terminal.write(`${colors.yellow}Last error: ${state.last_error}${colors.reset}`);
    }
    if (state.completed_tasks.length > 0) {
      this.terminal.write(`Completed tasks: ${state.completed_tasks.join(', ')}`);
    }
    if (halted) {
      this.terminal.write(`\n${colors.yellow}To resume: run the runner with "resume"${colors.reset}`);
    }
  }
}
