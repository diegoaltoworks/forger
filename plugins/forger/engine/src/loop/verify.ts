/**
 * `verify --pr N`: run the fresh-context verifier on a PR's head and write the
 * record `merge` will read (ADR 0010). The input is built by `verify-input.ts`;
 * everything that touches the world (gh, git, the checkout, the agent, files)
 * sits here behind the injected runner and agent.
 */

import {randomUUID} from 'crypto';
import {appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from 'fs';
import {join} from 'path';

import {DEFAULT_GENERATED, type CiProof, type Tier} from '../config';
import {capturing, type AgentResult, type AgentRunner, type CapturingRunner, type CommandRunner, type ReturnedFile, type SandboxInside, type SpecReport, type Tracker} from '../ports';
import {BASELINE_MANIFEST, parseBaselines, withoutBaseline, type BaselineManifest} from '../ui';
import {provenBy, stillProvable, takenFromChecks} from './ci-proof';
import {issueNumber} from './decline';
import {ciConfigured, failingChecks, namedChecks, PR_FIELDS, parsePr} from './pr-checks';
import {alreadyRerun, markRerun, rerunFailedJobs, rerunMarker, failedTests, type FlakyGate} from './flaky-gate';
import {decideGatesGreen, fromGatesCommand, type GatesGreen, isGatesGreen, stillPending} from './gates-green';
import {mergeEntries, partitionCriteria} from './mechanical';
import {evidenceHolds, failedCitations, noteCutOutput, SCREENSHOTS_DIR, type CommandRun, type CopyRecord} from './evidence-check';
import {parseCommandLog} from './run-logged';
import {EVIDENCE_DEMOTION, parseCriteria, parseUiStates, reduceVerdict, type CheckedEntry, type Criterion} from './verdict';
import {buildVerifierInput, recordVerdict, type VerdictRecord} from './verify-input';
import {WORKER_ROLE_VAR, WORKER_TICKET_VAR, WORKER_WORKTREE_VAR} from './worker-env';
import {dropCheckout, freeBytes, isOutOfSpace, makeOwnedCheckout, outOfSpaceMessage, unmarkCheckout} from './scratch';
import {resolveSubject} from './verify-subject';
import {dropKept, judgementsFile, keepJudgement, readKept, returnedNotes, VERIFY_RUN_VAR, type VerifyRun} from './verify-progress';
import {baseCommands, verifierDiff} from './verify-diff';
import {setVerifyStatus, VERIFY_STATUS_CONTEXT, verifyStatusFor, withoutVerifyStatus, type VerifyStatus, type VerifyStatusOutcome} from './verify-status';
import {hostCopyCommand, type CopyCommand} from './copy-command';
import {forgerCheckOf, runForgerCheck} from './engine-check';

export interface VerifyOptions {
  pr: number;
  queue: 'tracker' | 'file';
  /** The configured tracker; a ticket's criteria are read from it when `queue` is `tracker`. */
  tracker: Pick<Tracker, 'text'>;
  /** Whether the verify status goes to the code host. */
  publishStatus: boolean;
  /** The only branch a pull request may target to be judged: one aimed at a branch its author made would choose its own gates and hide part of its diff. */
  baseBranch?: string;
  ticketNaming: 'closing-reference' | 'backlog-id' | 'key-in-title';
  /** The ticket number the key in a pull request's title names; given when `ticketNaming` is `key-in-title`. */
  ticketOfTitle?: ((title: string) => number | null) | undefined;
  backlogFile: string;
  /** Directory holding the verdict records. */
  verdictsDir: string;
  /** Where the disposable checkout is made: under the state directory, never the system temp folder. */
  tmpDir: string;
  tier: Tier;
  /** `verify.setup` as configured: a shell command, "" for no setup, null to use the gates' install step, else the lockfile's. */
  setup: string | null;
  /** `verify.ci_proves` as loaded; the base branch's config wins when it tracks one. */
  ciProves?: CiProof[];
  /** `verify.generated` as loaded; the base branch's config wins when it tracks one. */
  generated?: string[];
  /** The config file's path in the repository. */
  configPath?: string;
  model: string;
  /** The command the harness is asked to run; it carries the verifier's prompt. */
  verifierCommand: string;
  /** The engine's plugin root, given to the verifier's session. */
  pluginRoot?: string | undefined;
  timeoutMinutes: number;
  killGraceSeconds: number;
  sessionId: string;
  /** The spec report of the head checkout; null or absent when there is no spec to bind criteria to. */
  specReport?: (checkoutDir: string) => SpecReport | null;
  /** Seals the record as the engine's own; absent, it is written without a seal and `merge` refuses it. */
  seal?: (record: VerdictRecord) => VerdictRecord;
  /** Posts the verdict as the project's GitHub App; absent, the status is posted with the token at hand. */
  publishAs?: ((head: string, status: VerifyStatus) => Promise<string | null>) | undefined;
  /** Reads the base's baselines, and sets the `forger/verify` status on the head; on a GitHub tracker the verdict is published only when given. */
  capture?: CapturingRunner;
  /** This engine's script, which runs a criterion's `forger check` in the copy. */
  engineScript?: string | undefined;
  /** The command prefix that records a command in the copy's log (`run-logged --file <log>` is appended); absent when no log is kept. */
  runLogged?: string | undefined;
  /** The command prefix the verifier reports one judgement with; absent when none is kept. */
  verifyNote?: string;
  /** Set when the verifier's sandbox leaves the host: the paths it has there. Its log and judgements then come back with the run. */
  inside?: SandboxInside | undefined;
  /** The configured gates command; run in the copy to decide "Gates green" on a repository without CI. */
  gates?: string | undefined;
  /** Runs the setup and the gates in the copy: the pull request's own code. The engine's runner on the host when absent. */
  inCopy?: CopyCommand | undefined;
  /** How long the criteria that need the checks wait for unfinished ones before they are cannot_tell; 0 or absent does not wait. */
  checksTimeoutMs?: number;
  /** Told when no setup ran in the copy, or the base's baselines could not be read. */
  warn?: (message: string) => void;
  /** Told when a gate failed and then passed on a rerun with no change; records and tickets it. */
  onFlaky?: (flaky: FlakyGate) => void;
  pollMs?: number;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  now?: () => Date;
}

/** The record as written, plus what publishing it as a commit status did. */
export type VerifyResult = VerdictRecord & {status?: VerifyStatusOutcome};

/** The images a PR changed under docs/screenshots/, from `gh pr diff --name-only`. */
function changedScreenshots(nameOnly: string): string[] {
  return nameOnly
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.startsWith(SCREENSHOTS_DIR) && /\.(png|jpe?g|gif|webp)$/i.test(l) && !/\.diff\.png$/i.test(l));
}

/** A UI state the ticket names while the PR changed no screenshot cannot be seen, so it is cannot_tell. */
function unseenStates(states: Criterion[]): CheckedEntry[] {
  return states.map(c => ({criterion: c.id, verdict: 'cannot_tell', missing: 'no_state', evidence: [], demoted: 'the PR changed no screenshot under docs/screenshots/'}));
}

/**
 * The baselines the owner approved, read from the PR's base and not its head: a
 * PR that approves its own screenshots would otherwise keep them from being judged.
 * Read through a capturing runner: git's own error line, left in the output, reads
 * as a failed `verify`.
 */
function baseBaselines(capture: CapturingRunner, base: string | undefined, warn?: (message: string) => void): BaselineManifest {
  if (!base) return {approved: []};
  const shown = capture(`git show origin/${base}:${BASELINE_MANIFEST}`);
  try {
    if (shown.exitCode === 0) return parseBaselines(shown.stdout);
    const listed = capture(`git ls-tree --full-tree origin/${base} -- ${BASELINE_MANIFEST}`);
    if (listed.exitCode === 0 && !listed.stdout) return {approved: []};
  } catch {
    // a manifest that does not parse is reported like one that cannot be read
  }
  warn?.(`note: the UI baselines on origin/${base} could not be read, so no screenshot counts as approved; verify goes on`);
  return {approved: []};
}

/** The install step of a gates command: its segments up to and including the first that installs. Pure. */
export function installStep(gates: string): string | null {
  const parts = gates.split('&&').map(p => p.trim()).filter(Boolean);
  const at = parts.findIndex(p => /\binstall\b|\bci\b/.test(p));
  return at === -1 ? null : parts.slice(0, at + 1).join(' && ');
}

/** Where the setup command that ran came from. */
type SetupSource = 'configured' | 'gates' | 'lockfile';

export interface SetupChoice {
  command: string;
  source: SetupSource;
}

/** The frozen install for each lockfile at the root of a copy, in the order they are looked for. */
export const LOCKFILE_INSTALLS: readonly {file: string; command: string}[] = [
  {file: 'bun.lock', command: 'bun install --frozen-lockfile'},
  {file: 'bun.lockb', command: 'bun install --frozen-lockfile'},
  {file: 'package-lock.json', command: 'npm ci'},
  {file: 'pnpm-lock.yaml', command: 'pnpm install --frozen-lockfile'},
  {file: 'yarn.lock', command: 'yarn install --frozen-lockfile'},
  {file: 'uv.lock', command: 'uv sync --frozen'},
  {file: 'Cargo.lock', command: 'cargo fetch --locked'},
];

/**
 * What runs in the verifier's copy before the model starts: the configured command, else the gates'
 * install step, else the frozen install for a lockfile at the root of the copy. A configured empty
 * string turns setup off. Pure; `hasFile` says whether a file exists at the root of the copy.
 */
export function chooseSetup(setup: string | null | undefined, gates: string, hasFile: (name: string) => boolean): SetupChoice | null {
  if (setup !== null && setup !== undefined) {
    const configured = setup.trim();
    return configured ? {command: configured, source: 'configured'} : null;
  }
  const step = installStep(gates);
  if (step) return {command: step, source: 'gates'};
  const found = LOCKFILE_INSTALLS.find(l => hasFile(l.file));
  return found ? {command: found.command, source: 'lockfile'} : null;
}

const NO_SETUP_WARNING =
  "verify: no setup ran in the verifier's copy: verify.setup is unset, the gates name no install step and the copy has no recognised lockfile at its root; put one in verify.setup in .forger/workloop.config.json";

/** The verifier could not be set up to run: an infrastructure fault, never a verdict on the ticket's criteria. */
export class VerifyInfraError extends Error {
  /** `byPullRequest` marks a failure the pull request's own code can cause, which a fix to it can mend. */
  constructor(message: string, readonly byPullRequest = false) {
    super(`infrastructure error: ${message}`, {cause: message});
    this.name = 'VerifyInfraError';
  }
}

export function verdictFile(dir: string, pr: number, head: string): string {
  return join(dir, `pr-${pr}-${head}.json`);
}

/** Where the verifier's reply is kept when no verdict was read from it: beside the verdict record, same name. */
export function replyFile(dir: string, pr: number, head: string): string {
  return verdictFile(dir, pr, head).replace(/\.json$/, '.reply.txt');
}

/** Where a non-pass verdict's command log is kept: beside the verdict record, same name. */
export function commandLogFile(dir: string, pr: number, head: string): string {
  return verdictFile(dir, pr, head).replace(/\.json$/, '.commands.jsonl');
}

export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The ticket's criteria: the issue's Acceptance section on GitHub, `acceptance_criteria` in a file backlog. */
function criteriaFor(opts: VerifyOptions, ticket: string): {criteria: Criterion[]; uiStates: Criterion[]} {
  if (opts.queue === 'tracker') {
    const issue = issueNumber(ticket);
    if (issue === null) throw new Error(`"${ticket}" is not an issue-<n> ticket`);
    const body = opts.tracker.text(issue);
    return {criteria: parseCriteria(body), uiStates: parseUiStates(body)};
  }
  const data = JSON.parse(readFileSync(opts.backlogFile, 'utf-8')) as {features?: Record<string, {acceptance_criteria?: string[]}>};
  const texts = data.features?.[ticket]?.acceptance_criteria;
  if (!texts) throw new Error(`"${ticket}" is not in the backlog`);
  return {criteria: texts.map((text, i) => ({id: `c${i + 1}`, text})), uiStates: []};
}

function inBacklog(file: string, ticket: string): boolean {
  try {
    const data = JSON.parse(readFileSync(file, 'utf-8')) as {features?: Record<string, unknown>};
    return Boolean(data.features && ticket in data.features);
  } catch {
    return false;
  }
}

/** What the engine recorded in the verifier's copy: its files, and the commands run through the log. */
export function copyRecord(root: string, commands: CommandRun[], inside?: SandboxInside): CopyRecord {
  return {
    commands,
    roots: [root, ...(existsSync(root) ? [realpathSync(root)] : []), ...(inside ? [inside.root] : [])],
    fileLines(path) {
      const file = join(root, path);
      if (!existsSync(file) || !statSync(file).isFile()) return null;
      return readFileSync(file, 'utf-8').split('\n').length;
    },
  };
}

const MAX_RETURNED_LOG = 32 * 1024 * 1024;
const MAX_RETURNED_NOTES = 1024 * 1024;

/** The command log a sandbox returned; without it no citation can be checked, which says nothing about the change. */
function returnedLog(file: ReturnedFile | undefined, result: AgentResult): string {
  if (file && 'text' in file) return file.text;
  const last = result.output.trim().split(/\r?\n/).at(-1)?.slice(-300);
  const ended = result.exitCode === 0 ? '' : ` (the run ended with exit ${result.exitCode}${last ? `: ${last}` : ''})`;
  throw new VerifyInfraError(`the verifier's command log could not be read from its sandbox: ${file?.error ?? 'the sandbox returned no file'}${ended}`);
}

/** The waiting on the checks of the verified head. All its waits share one limit. */
function checksWatch(run: CommandRunner, opts: VerifyOptions, head: string) {
  const pollMs = opts.pollMs ?? 10_000;
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
  let waited = 0;
  /** Null once the pull request has moved on: another head's checks decide nothing here. */
  const read = (): unknown => {
    const view = JSON.parse(run(`gh pr view ${opts.pr} --json headRefOid,statusCheckRollup`)) as {headRefOid?: string; statusCheckRollup?: unknown};
    return view.headRefOid && view.headRefOid !== head ? null : withoutVerifyStatus(view.statusCheckRollup);
  };
  return {
    /** Reads until `done` holds, the limit is spent or the head moves; returns the last rollup of the verified head. */
    async until(start: unknown, done: (rollup: unknown) => boolean): Promise<unknown> {
      let current = start;
      while (!done(current) && waited < (opts.checksTimeoutMs ?? 0)) {
        await sleep(pollMs);
        waited += pollMs;
        const next = read();
        if (next === null) break;
        current = next;
      }
      return current;
    },
    /** The checks one poll from now, with the whole limit ahead of them; null once the head has moved. */
    async afresh(): Promise<unknown> {
      waited = 0;
      await sleep(pollMs);
      return read();
    },
  };
}

/** Decides each "Gates green" criterion from the head's CI checks, waiting for unfinished ones; the verifier model never sees it. */
async function decideGates(run: CommandRunner, opts: VerifyOptions, criteria: Criterion[], rollup: unknown, ci: boolean, dir: string, head: string, watch: ReturnType<typeof checksWatch>): Promise<CheckedEntry[]> {
  const marker = rerunMarker(opts.verdictsDir, opts.pr, head);
  const wait = async (c: Criterion, startRollup: unknown): Promise<{result: GatesGreen; rollup: unknown}> => {
    const current = await watch.until(startRollup, r => decideGatesGreen(c, r, ci).state !== 'pending');
    return {result: decideGatesGreen(c, current, ci), rollup: current};
  };
  const entries: CheckedEntry[] = [];
  for (const c of criteria) {
    let {result, rollup: current} = await wait(c, rollup);
    if (result.state === 'decided' && result.entry.verdict === 'not_met' && failingChecks(current).length > 0 && !alreadyRerun(marker)) {
      const failed = failingChecks(current);
      markRerun(marker);
      const rerun = rerunFailedJobs(run, head);
      if (!rerun.started) {
        result = {state: 'decided', entry: {...result.entry, evidence: [...result.entry.evidence, {kind: 'ci', ref: `rerun not started: ${rerun.why}`}]}};
      } else {
        const fresh = await watch.afresh();
        const again = fresh === null ? {result} : await wait(c, fresh);
        if (fresh === null) {
          // the rerun's result belongs to checks that can no longer be read, so the failure stands
        } else if (again.result.state === 'decided' && again.result.entry.verdict === 'met') {
          opts.onFlaky?.({pr: opts.pr, head, check: failed.join(', '), tests: rerun.tests});
          result = {state: 'decided', entry: {...again.result.entry, evidence: [...again.result.entry.evidence, {kind: 'ci', ref: `${failed.join(', ')}: failed, then passed on a rerun with no change`}]}};
        } else if (again.result.state === 'decided') {
          result = {state: 'decided', entry: {...again.result.entry, evidence: [...again.result.entry.evidence, {kind: 'ci', ref: 'failed again on a rerun with no change'}]}};
        } else result = again.result;
      }
    }
    if (result.state === 'decided') entries.push(result.entry);
    else if (result.state === 'pending') entries.push(stillPending(c));
    else entries.push(await gatesCommandEntry(run, opts, c, dir, head, marker));
  }
  return entries;
}

/** A repository without CI: the gates command in the copy, and once more when it fails. */
async function gatesCommandEntry(run: CommandRunner, opts: VerifyOptions, c: Criterion, dir: string, head: string, marker: string): Promise<CheckedEntry> {
  if (!opts.gates) return stillPending(c);
  const gates = opts.gates;
  const inCopy = opts.inCopy ?? hostCopyCommand(run);
  const attempt = async (): Promise<string | null> => {
    const done = await inCopy(gates, dir);
    return done.ok ? null : done.output;
  };
  const first = await attempt();
  if (first === null) return fromGatesCommand(c, opts.gates, true);
  if (alreadyRerun(marker)) return fromGatesCommand(c, opts.gates, false);
  markRerun(marker);
  if ((await attempt()) !== null) return fromGatesCommand(c, opts.gates, false);
  opts.onFlaky?.({pr: opts.pr, head, check: 'the gates command', tests: failedTests(first)});
  return {...fromGatesCommand(c, opts.gates, true), evidence: [{kind: 'command', ref: opts.gates}, {kind: 'command', ref: 'failed, then passed on a rerun with no change'}]};
}

export async function verifyPr(run: CommandRunner, agent: AgentRunner, given: VerifyOptions): Promise<VerifyResult> {
  let view: {headRefOid?: string; title?: string; url?: string; headRefName?: string; baseRefName?: string; body?: string; statusCheckRollup?: unknown};
  try {
    view = JSON.parse(run(`gh pr view ${given.pr} --json ${PR_FIELDS},headRefName,baseRefName,body,title,url`));
  } catch {
    throw new VerifyInfraError(`cannot read PR #${given.pr}`);
  }
  const pr = parsePr(JSON.stringify({...view, statusCheckRollup: withoutVerifyStatus(view.statusCheckRollup)}));
  if (!pr || !view.headRefOid) throw new VerifyInfraError(`cannot read PR #${given.pr}`);
  if (given.baseBranch !== undefined) {
    if (view.baseRefName !== given.baseBranch) throw new Error(`PR #${given.pr} targets ${view.baseRefName || 'an unreadable base'}, not the base branch ${given.baseBranch}`);
  }
  // Before the base's config is read, so the gates are the ones the base has now.
  if (view.baseRefName && (given.capture ?? capturing(run))(`git fetch --quiet origin ${shellQuote(view.baseRefName)}`).exitCode !== 0) {
    given.warn?.(`note: origin/${view.baseRefName} could not be fetched, so the copy may read a stale base; verify goes on`);
  }
  const opts: VerifyOptions = {...given, ...baseCommands(run, view.baseRefName, given.configPath, {gates: given.gates, setup: given.setup}, given.warn)};
  const head = view.headRefOid;
  const found = resolveSubject({branch: view.headRefName ?? '', body: view.body ?? '', prUrl: view.url, title: view.title, ticketOfTitle: opts.ticketOfTitle, ticketNaming: opts.ticketNaming, inBacklog: id => inBacklog(opts.backlogFile, id)});
  const ticket = found.kind === 'ticket' ? found.ticket : `pr-${opts.pr}`;

  const {criteria: acceptance, uiStates} = found.kind === 'ticket' ? criteriaFor(opts, ticket) : {criteria: found.criteria, uiStates: []};
  const criteria = [...acceptance, ...uiStates];
  if (acceptance.length === 0) throw new Error(`${ticket} has no acceptance criteria to verify`);

  try {
    run(`git fetch origin pull/${opts.pr}/head`);
  } catch (e) {
    throw new VerifyInfraError(`cannot fetch PR #${opts.pr}: ${(e as Error).message}`);
  }
  const outOfSpace = (e: unknown): never => {
    if (!isOutOfSpace(e)) throw e;
    const cause = e instanceof VerifyInfraError ? e.cause : e instanceof Error ? e.message : String(e);
    throw new VerifyInfraError(outOfSpaceMessage(opts.tmpDir, freeBytes(opts.tmpDir), String(cause)));
  };
  let dir = '';
  try {
    dir = makeOwnedCheckout(opts.tmpDir, `verify-${opts.pr}-`);
  } catch (e) {
    outOfSpace(e);
  }
  const log = `${dir}.commands.jsonl`;
  const notes = judgementsFile(opts.verdictsDir, opts.pr, head);
  // What the verifier is told: its own paths, which are the host's only when it runs there.
  const {inside} = opts;
  const at = inside ? {root: inside.root, log: `${inside.files}/forger-commands.jsonl`, notes: `${inside.files}/forger-judgements.jsonl`} : {root: dir, log, notes};
  const runLogged = opts.runLogged ? `${opts.runLogged} --file ${shellQuote(at.log)} --root ${shellQuote(at.root)}` : undefined;
  try {
    run(`git worktree add --detach ${shellQuote(dir)} ${head}`);
    const setup = chooseSetup(opts.setup, opts.gates ?? '', name => existsSync(join(dir, name)));
    if (!setup && opts.setup === null) opts.warn?.(NO_SETUP_WARNING);
    if (setup) {
      const done = await (opts.inCopy ?? hostCopyCommand(run))(setup.command, dir);
      if (!done.ok) throw new VerifyInfraError(`setup failed in the verifier's copy (${setup.command}): ${done.output}`, true);
    }
    let report: SpecReport | null = null;
    try {
      report = opts.specReport?.(dir) ?? null;
    } catch {
      // an unreadable spec decides nothing; every criterion stays with the verifier
    }
    const changed = uiStates.length > 0 ? changedScreenshots(run(`gh pr diff ${opts.pr} --name-only`)) : [];
    const manifest = baseBaselines(opts.capture ?? capturing(run), view.baseRefName, opts.warn);
    const screenshots = withoutBaseline(changed, manifest);
    const approved = changed.filter(c => !screenshots.includes(c));
    const unseen = changed.length === 0 ? uiStates : [];
    const watch = checksWatch(run, opts, head);
    const startRollup = withoutVerifyStatus(view.statusCheckRollup);
    let ci: boolean | undefined;
    const hasCi = () => (ci ??= view.baseRefName ? ciConfigured(run, view.baseRefName) : false);
    const gateCriteria = criteria.filter(isGatesGreen);
    const gates = async (from: unknown) => (gateCriteria.length > 0 ? decideGates(run, opts, gateCriteria, from, hasCi(), dir, head, watch) : []);
    // Without CI the gates command decides, and it runs in the copy before the verifier has written to it.
    const gatesFirst = gateCriteria.length > 0 && namedChecks(startRollup).length === 0 && !hasCi() ? await gates(startRollup) : null;
    const source = {pr: opts.pr, head, base: view.baseRefName, configPath: opts.configPath, loaded: opts.ciProves ?? []};
    const others = criteria.filter(c => !gateCriteria.includes(c));
    const {proven, proofs, rollup} = takenFromChecks(run, source, others);
    // Like the gates, these run before the verifier has written to the copy.
    const engineChecks: Criterion[] = [];
    const ran: CheckedEntry[] = [];
    for (const c of others) {
      if (proven.some(p => p.criterion === c)) continue;
      const named = forgerCheckOf(c.text);
      if (!named) continue;
      const entry = await runForgerCheck(c, named, {inCopy: opts.inCopy ?? hostCopyCommand(run), dir, engine: opts.engineScript, branch: view.headRefName ?? ''});
      if (!entry) continue;
      engineChecks.push(c);
      ran.push(entry);
    }
    const unsettled = opts.checksTimeoutMs && rollup !== undefined ? stillProvable(others, proofs, rollup, hasCi()) : [];
    const waiting = unsettled.filter(c => !engineChecks.includes(c));
    const taken = new Set([...gateCriteria, ...proven.map(p => p.criterion), ...engineChecks, ...waiting]);
    const {mechanical: specDecided, remaining: toJudge} = partitionCriteria(criteria.filter(c => !taken.has(c)), report);
    const remaining = toJudge.filter(c => !unseen.includes(c));
    const subject = {pr: opts.pr, head, ticket, verifier: opts.model, at: (opts.now?.() ?? new Date()).toISOString()};
    const gate = {checks: pr.checks, failing_checks: pr.failing_checks};
    let read: {diff: string; unread: string[]} | undefined;
    const diffOnce = () => {
      if (read) return read;
      const {diff, summarised} = verifierDiff(run, opts.capture ?? capturing(run), {pr: opts.pr, head, base: view.baseRefName, configPath: opts.configPath, loaded: opts.generated ?? DEFAULT_GENERATED});
      // A changed screenshot is opened by the verifier, so it is not among the unread.
      return (read = {diff, unread: summarised.filter(f => !screenshots.includes(f))});
    };
    const kept = readKept(notes, criteria);
    const settledIds = new Set(kept.map(k => k.criterion));
    let asks = 0;
    const ask = async (criteriaAsked: Criterion[], failed?: {criterion: string; citations: string[]}[]) => {
      const {diff, unread} = diffOnce();
      const verifyRun: VerifyRun = {...at, criteria: criteriaAsked};
      const result = await agent.run({
        prompt: buildVerifierInput({criteria: criteriaAsked, decided: [...gateCriteria, ...engineChecks, ...waiting.filter(c => !criteriaAsked.includes(c))], fromChecks: proven.map(p => ({text: p.criterion.text, checks: p.checks})), diff, summarised: unread.length > 0, gate, setupRan: Boolean(setup), screenshots, approved, runLogged, failedCitations: failed, note: opts.verifyNote, kept}),
        // a harness refuses a session id it has already used
        sessionId: asks++ === 0 ? opts.sessionId : randomUUID(),
        tier: opts.tier,
        model: opts.model,
        workerCommand: opts.verifierCommand,
        cwd: dir,
        // The hook holds a session with the worker role to the worker's rules; the verifier reads code a worker wrote.
        env: {[WORKER_ROLE_VAR]: 'worker', [WORKER_TICKET_VAR]: ticket, [WORKER_WORKTREE_VAR]: at.root, ...(opts.verifyNote ? {[VERIFY_RUN_VAR]: JSON.stringify(verifyRun)} : {})},
        ...(inside ? {returns: [{path: at.log, maxBytes: MAX_RETURNED_LOG}, {path: at.notes, maxBytes: MAX_RETURNED_NOTES}]} : {}),
        readOnly: true,
        ref: `pull/${opts.pr}/head`,
        pluginRoot: opts.pluginRoot,
        timeoutMinutes: opts.timeoutMinutes,
        killGraceSeconds: opts.killGraceSeconds,
      });
      // Appended, so a second round still has the first one's commands, as on the host.
      if (inside) appendFileSync(log, `${returnedLog(result.returned?.[at.log], result)}\n`);
      const commands = existsSync(log) ? parseCommandLog(readFileSync(log, 'utf-8')) : [];
      const record = copyRecord(dir, commands, inside);
      const holds = (e: Parameters<typeof evidenceHolds>[1]) => evidenceHolds(record, e);
      const back = result.returned?.[at.notes];
      if (back && 'text' in back) for (const note of returnedNotes(verifyRun, back.text, holds)) keepJudgement(notes, note);
      const reply = result.reply ?? result.output;
      const judged = recordVerdict(subject, criteriaAsked, reply, holds, settledIds);
      return {holds, reply, judged: {...judged, entries: noteCutOutput(judged.entries, commands, record.roots)}};
    };
    const reused: CheckedEntry[] = [];
    const judge = async (wanted: Criterion[]) => {
      reused.push(...kept.filter(k => wanted.some(c => c.id === k.criterion)).map(({text: _, ...entry}) => entry));
      const asked = wanted.filter(c => !settledIds.has(c.id));
      if (asked.length === 0) return [];
      const first = await ask(asked);
      let judged = first.judged;
      const redo = judged.problems.length === 0 ? judged.entries.filter(e => e.demoted?.startsWith(EVIDENCE_DEMOTION)) : [];
      if (redo.length > 0) {
        const failed = redo.map(e => ({criterion: e.criterion, citations: failedCitations(e.evidence, first.holds)}));
        const second = await ask(asked.filter(c => redo.some(e => e.criterion === c.id)), failed);
        if (second.judged.problems.length === 0) {
          const again = new Map(second.judged.entries.map(e => [e.criterion, e]));
          judged = {...judged, entries: judged.entries.map(e => again.get(e.criterion) ?? e)};
          judged = {...judged, decision: reduceVerdict(judged.entries)};
        }
      }
      return [{judged, reply: first.reply}];
    };
    const rounds = remaining.length > 0 ? await judge(remaining) : [];

    // Only now is anything waited for: the checks ran while the verifier was judging.
    const settled = waiting.length > 0 ? await watch.until(rollup, r => stillProvable(waiting, proofs, r, hasCi()).length === 0) : rollup;
    const provenLate = provenBy(waiting, proofs, settled);
    const pending = waiting.length > 0 ? stillProvable(waiting, proofs, settled, hasCi()) : [];
    const unproven = waiting.filter(c => !pending.includes(c) && !provenLate.some(p => p.criterion === c));
    if (unproven.length > 0) rounds.push(...(await judge(unproven)));
    const gatesDecided = gatesFirst ?? (await gates(waiting.length > 0 ? settled : startRollup));

    const allProven = [...proven, ...provenLate];
    const mechanical = [...gatesDecided, ...ran, ...allProven.map(p => p.entry), ...pending.map(stillPending), ...specDecided, ...unseenStates(unseen)];
    const fromChecks = allProven.length > 0 ? {fromChecks: allProven.map(p => ({criterion: p.criterion.id, checks: p.checks}))} : {};
    // An attempt that gave no usable verdict leaves its judgements for the next one on this head.
    if (rounds.every(r => !r.judged.noVerdict && r.judged.problems.length === 0)) dropKept(notes);
    if (rounds.length === 0 && reused.length === 0) {
      return await writeRecord(opts, setup, log, {...subject, ...fromChecks, verifier: 'spec-check', ...mergeEntries(criteria, mechanical, []), problems: []});
    }
    const unreadable = rounds.find(r => r.judged.noVerdict);
    const unread = read?.unread ?? [];
    const entries = [...reused, ...rounds.flatMap(r => r.judged.entries)];
    const problems = rounds.flatMap(r => r.judged.problems);
    return await writeRecord(opts, setup, log, {...subject, ...(unreadable ? {noVerdict: true} : {}), ...fromChecks, ...(unread.length > 0 ? {summarised: unread} : {}), ...mergeEntries(criteria, mechanical, entries), problems}, (unreadable ?? rounds[0])?.reply);
  } catch (e) {
    return outOfSpace(e);
  } finally {
    rmSync(log, {force: true});
    dropCheckout(run, dir);
    unmarkCheckout(dir);
  }
}

async function writeRecord(opts: VerifyOptions, setup: SetupChoice | null, log: string, base: VerdictRecord, reply?: string): Promise<VerifyResult> {
  mkdirSync(opts.verdictsDir, {recursive: true});
  const replyKept = replyFile(opts.verdictsDir, base.pr, base.head);
  rmSync(replyKept, {force: true});
  let keptReply: string | null = null;
  if (base.noVerdict && reply !== undefined) {
    writeFileSync(replyKept, reply);
    keptReply = replyKept;
  }
  const kept = commandLogFile(opts.verdictsDir, base.pr, base.head);
  const unchecked = base.entries.some(e => e.demoted?.startsWith(EVIDENCE_DEMOTION));
  let commandLog: string | null = null;
  rmSync(kept, {force: true});
  if ((base.decision !== 'pass' || unchecked) && existsSync(log)) {
    renameSync(log, kept);
    commandLog = kept;
  }
  const judged: VerdictRecord = {...base, ...(opts.baseBranch === undefined ? {} : {base: opts.baseBranch}), setup, commandLog, ...(base.noVerdict ? {reply: keptReply} : {})};
  const record = opts.seal ? opts.seal(judged) : judged;
  writeFileSync(verdictFile(opts.verdictsDir, record.pr, record.head), JSON.stringify(record, null, 2) + '\n');
  return publishVerdict(opts, record);
}

/** Posts a record's decision on its head; the answer carries how that went when the project publishes verdicts. */
export async function publishVerdict(opts: Pick<VerifyOptions, 'publishStatus' | 'capture' | 'publishAs'>, record: VerdictRecord): Promise<VerifyResult> {
  if (!opts.publishStatus || !opts.capture) return record;
  if (opts.publishAs) {
    const status = verifyStatusFor(record.decision, record.noVerdict === true);
    const error = await opts.publishAs(record.head, status);
    return {...record, status: {context: VERIFY_STATUS_CONTEXT, state: status.state, ...(error === null ? {} : {error})}};
  }
  return {...record, status: setVerifyStatus(opts.capture, record.head, record.decision, record.noVerdict === true)};
}
