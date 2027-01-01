/**
 * Work-loop configuration. Everything project-specific lives in the consumer
 * repo's `.forger/workloop.config.json`; this module defines the shape, the
 * defaults, and the merge. `mergeConfig` is pure and is where the tests live;
 * `loadConfig` is the thin I/O wrapper around it.
 */

import {existsSync, readFileSync} from 'fs';
import {join} from 'path';

import {type CiProof, validateCiProves} from './ci-proves';
import {DEFAULT_GENERATED, validateGenerated} from './verify-generated';
import {DEFAULT_SUPERVISE, validateSupervise, type SuperviseSettings} from './supervise';
import {type JiraSettings, jiraProblems, mergeJira} from './jira-settings';
import {CONFIG_FILE, FORGER_DIR, detectLayout, toPhysical} from './layout';

export interface Tier {
  /** A role (`fast`, `standard`, `deep`, or one the project defines in `models`) or a literal model id. */
  model: string;
  budget: number;
}

/** What a model costs, in USD per million tokens, for a harness that reports tokens and not cost. */
export interface ModelPrice {
  input: number;
  output: number;
  /** Cached input tokens; defaults to `input`. */
  cached_input?: number;
}

export type CredentialKind = 'api_key' | 'subscription';

/** A skill slot maps to an installed skill name, or to a SKILL.md the worker reads and follows. */
export type SkillMapping = string | {file: string};

interface SandboxLimits {
  memory: string;
  cpus: number;
  pids: number;
  tmp: string;
}

export interface CommitAuthor {
  name: string;
  email: string;
}

export interface WorkloopConfig {
  /** Only tickets with this `repo` (or no `repo`) are worked here. null = no filter. */
  repo: string | null;
  /** Slash command the runner invokes per iteration (no leading slash). */
  worker_command: string;
  /** Quality-gate command the worker runs; surfaced to the agent, not run here. */
  gates: string;
  /** Branch an iteration must land on; verifyMerged() checks HEAD against it. */
  base_branch: string;
  /**
   * Checks, by name, that a merge needs. Name the CI's last job when it reports commit statuses job by job:
   * between two jobs every posted status reads as passed. Empty reads the posted checks only.
   */
  required_checks: string[];
  /** Role -> the model id the agent adapter is given. A tier naming anything else is taken as a model id. */
  models: Record<string, string>;
  model_by_priority: {P0: Tier; default: Tier; [k: string]: Tier};
  /** Model id -> price, so a harness that reports tokens only can enforce the budget. Default none: such a run has no spend limit. */
  model_prices: Record<string, ModelPrice>;
  effort_multiplier: Record<string, number>;
  /**
   * The tier the verifier runs on (ADR 0010). null picks one other than the
   * default worker tier from `model_by_priority`, so it does not share the
   * worker's blind spots.
   */
  verifier: Tier | null;
  /**
   * What the engine runs in the verifier's throwaway copy of the PR head before the model starts.
   * `setup` is a shell command; "" runs nothing; null uses the install step of `gates` (the leading
   * `cd` and install segments), else the frozen install for a lockfile at the root of the copy.
   * `ci_proves` names criterion commands the verifier does not run when the named checks succeeded
   * on the head. `generated` globs name the files the verifier gets one line for instead of their diff.
   */
  verify: {setup: string | null; ci_proves: CiProof[]; generated: string[]};
  limits: {
    /** The most the loop's agent runs may cost in one UTC day, in USD; absent, there is no daily limit. */
    dailyBudget?: number;
    timeoutMinutes: number;
    /** Seconds between SIGTERM and SIGKILL to the worker's process group on timeout. */
    killGraceSeconds: number;
    maxConsecutiveFailures: number;
    pauseBetweenIterations: number;
    pauseAfterFailure: number;
    maxStallIterations: number;
    /** Declined picks in a row that halt the loop. */
    maxConsecutiveDeclines: number;
    /** Tickets set aside in a row, with no merge between them, that halt the loop. */
    maxSetAside: number;
    /** Verifier rounds per PR before the ticket is handed to the owner (ADR 0010). */
    maxVerifyRounds: number;
    /** Seconds `verify` and `merge` wait for the engine's uncommitted changes to go before they refuse. */
    engineChangedWaitSeconds: number;
    /** Seconds a git command that talks to a remote may run before it is ended and tried once more. */
    networkGitTimeoutSeconds: number;
  };
  /**
   * Workers the loop runs at once (ADR 0011). 1 is the single-worker loop; a
   * higher number runs tickets side by side in their own worktrees, as far as
   * the scheduling rule says they are safe together. A positive integer.
   */
  parallelism: number;
  /** The harness that runs the worker: `claude` (default), `opencode`, `codex` or `copilot`. */
  harness: string;
  /** Run with a harness that cannot refuse a tool call (see docs/reference/adapters.md); off by default. */
  allow_unguarded: boolean;
  /** Where workers run: `host` (default), a worktree on this machine. */
  sandbox: string;
  /**
   * The image of the `docker` sandbox when the repository has no `.devcontainer/` image. Forger ships none:
   * the image is the project's own and must meet the image contract (`check sandbox`).
   */
  sandbox_image: string | null;
  /** The image `run --detach` starts the engine in under the `docker` sandbox: the contract plus the `docker` CLI. */
  sandbox_engine_image: string | null;
  /**
   * Per-run limits a container sandbox applies: `memory` and `tmp` take a docker size such as `4g`,
   * `cpus` is a number of CPUs, `pids` the most processes.
   */
  sandbox_limits: SandboxLimits;
  /**
   * `env` names variables, beyond the built-in list, that a worker receives from the engine's environment.
   * `author` is the author of commits made in a container; a run with a GitHub App commits as the App instead.
   */
  worker: {env: string[]; author: CommitAuthor};
  /**
   * What a sandboxed run is given (ADR 0019). `github` names where the one repository-scoped token
   * comes from: `env` reads the variable `variable` (a read-only run, the verifier's, reads `read_variable` and never the write token); `app` mints an installation token per run from the
   * GitHub App whose id and private key sit in the two named variables. `model` names, per harness id,
   * which kind of model credential to pass: an `api_key` or a `subscription` token.
   */
  credentials: {
    github: {source: 'env' | 'app'; variable: string; read_variable: string; app_id_variable: string; app_key_variable: string};
    model: Record<string, CredentialKind>;
  };
  paths: {
    backlog: string;
    state: string;
    log: string;
    output: string;
    halt: string;
    /** Holds the pid of the one live runner. */
    lock: string;
    /** Append-only JSON lines, one per terminal event. */
    events: string;
    /** The worker's decline of the engine's pick, read once by the iteration that asked for it. */
    declined: string;
    /** The project's rules and gotchas, which the worker is told to follow. */
    process: string;
    /** One verdict record per verified PR head commit. */
    verdicts: string;
    /** One JSON line per opinion per `check` run inside a worker; local, never committed. */
    checks: string;
    /** The disposable checkouts `verify` and `critique` make; removed when each finishes. */
    tmp: string;
  };
  /**
   * Where the backlog lives. `github`: issues carrying the intake `label`
   * are the tickets, and an issue closed by a merged PR is completed (ADR
   * 0001). `local` and `none` read backlog.json; `none` also keeps the worker
   * off any tracker. `ignore` lists labels whose issues are not work - a
   * trailing `*` matches a prefix, as in `wayfinder:*`. `loop_logins` lists the
   * other accounts whose pull requests are the loop's own.
   */
  tracker: {kind: 'github' | 'local' | 'none' | 'jira'; label: string; ignore: string[]; loop_logins?: string[] | undefined; jira?: JiraSettings};
  /**
   * The version files and the changelog `release` writes: each file is JSON with the key that holds
   * the version; `pins` lists text files that name the release tag as `v<version>`. Absent, releases are not configured.
   */
  release?: {files: {path: string; key: string}[]; changelog: string; pins: string[]} | undefined;
  /**
   * Dependency upkeep. `cooldown_days`: how long a version must have been published before it is a
   * target. `max_tickets`: the most dependency tickets one `deps --file` run files.
   * `advisory_command`: prints the advisories that affect the project; a release that fixes one skips
   * the cooldown. `bot_logins`: the accounts whose pull requests are dependency bumps.
   */
  deps: {cooldown_days: number; max_tickets: number; advisory_command?: string; bot_logins: string[]};
  /** `supervise`'s pace and restart guard (see `SuperviseSettings`). */
  supervise: SuperviseSettings;
  /** `repeated_min_seconds`: a command must run longer than this to count as a repeated check in `report`. */
  measures: {repeated_min_seconds: number};
  /** What `check ticket` holds acceptance criteria to; `subjective_words` extends the built-in list, and more criteria than `max_count` warns. */
  criteria: {subjective_words: string[]; max_count: number};
  /**
   * Path globs of the files that hold guarantees (thresholds, budgets, baselines, layout floors).
   * `facts --guards` lists them; null uses the coverage baseline and the approved-baselines
   * manifest of the packs that are installed.
   */
  guards: string[] | null;
  /**
   * Where the machine-written loop files live (ADR 0015). `local` keeps them
   * beside the engine; `branch` keeps them on the `branch` of the remote and
   * makes the engine hold the lease while it runs. `host_name` is what the lease
   * calls the machine, beside its random id.
   */
  state: {home: 'local' | 'branch'; branch: string; host_name?: string};
  /**
   * Paths that stay modified in a checkout without being the worker's doing
   * (local settings, a work order). The dirty-tree check skips them, along
   * with the files the engine owns (`paths`). A directory covers what is under it.
   */
  local_only: string[];
  /** Accounts trusted beside the repository's owner: they approve an `owner reviews` ticket and start work from an issue. */
  owners: string[];
  /**
   * `start_without_approval`: an issue a trusted account opened starts work with no approval.
   * `daily_replies`: the most replies `intake` posts to people who are not trusted in one UTC day.
   */
  intake: {start_without_approval: boolean; daily_replies: number};
  /**
   * Skill slot -> installed skill name, or `{file}` naming a SKILL.md (absolute, or
   * relative to an installed collection's root or the forger plugin root). An unmapped slot, or a skill that is not
   * installed, uses forger's built-in step. `skills --json` resolves it.
   */
  skills: Record<string, SkillMapping>;
  /**
   * The flavour that picks a skill per slot: `"<name>"` or `"<name>@<version>"`, looked up in
   * `.forger/flavours/` then the plugin's. The `skills` map wins per slot. `default` is forger's built-ins.
   */
  flavour: string;
  /**
   * Model and vendor names the `docs` check flags in prose, matched as whole
   * words, case-insensitively. Prose names roles; adapters and config name models.
   */
  model_names: string[];
}

/**
 * What a consumer's workloop.config.json may contain: every field optional, and
 * nested sections may be partial (override just `limits.timeoutMinutes` and keep
 * the rest). mergeConfig fills the gaps from the defaults.
 */
export interface WorkloopConfigInput {
  repo?: string | null;
  worker_command?: string;
  gates?: string;
  base_branch?: string;
  required_checks?: string[];
  models?: Record<string, string>;
  model_by_priority?: Record<string, Tier>;
  model_prices?: Record<string, ModelPrice>;
  effort_multiplier?: Record<string, number>;
  verifier?: Tier | null;
  verify?: Partial<WorkloopConfig['verify']>;
  harness?: string;
  allow_unguarded?: boolean;
  sandbox?: string;
  sandbox_image?: string | null;
  sandbox_engine_image?: string | null;
  sandbox_limits?: Partial<SandboxLimits>;
  worker?: {env?: string[]; author?: Partial<CommitAuthor>};
  credentials?: {github?: Partial<WorkloopConfig['credentials']['github']>; model?: Record<string, CredentialKind>};
  parallelism?: number;
  limits?: Partial<WorkloopConfig['limits']>;
  paths?: Partial<WorkloopConfig['paths']>;
  tracker?: Partial<Omit<WorkloopConfig['tracker'], 'jira'>> & {jira?: Partial<WorkloopConfig['tracker']['jira']>};
  release?: {files?: {path: string; key: string}[]; changelog?: string; pins?: string[]};
  deps?: Partial<WorkloopConfig['deps']>;
  supervise?: Partial<SuperviseSettings>;
  measures?: Partial<WorkloopConfig['measures']>;
  criteria?: Partial<WorkloopConfig['criteria']>;
  guards?: string[] | null;
  state?: Partial<WorkloopConfig['state']>;
  local_only?: string[];
  owners?: string[];
  intake?: Partial<WorkloopConfig['intake']>;
  skills?: Record<string, SkillMapping>;
  flavour?: string;
  model_names?: string[];
}

/** Every key a config file may hold; the compiler refuses a key of the input type that is missing here. */
export const CONFIG_KEYS: readonly string[] = Object.keys({
  repo: 0, worker_command: 0, gates: 0, base_branch: 0, required_checks: 0, models: 0, model_by_priority: 0, model_prices: 0,
  effort_multiplier: 0, verifier: 0, verify: 0, harness: 0, allow_unguarded: 0, sandbox: 0, sandbox_image: 0,
  sandbox_engine_image: 0, sandbox_limits: 0, worker: 0, credentials: 0, parallelism: 0, limits: 0, paths: 0, tracker: 0,
  release: 0, deps: 0, supervise: 0, measures: 0, criteria: 0, guards: 0, state: 0, local_only: 0, owners: 0, intake: 0, skills: 0,
  flavour: 0, model_names: 0,
} satisfies Record<keyof WorkloopConfigInput, 0>);

/** The model a role stands for; a name that is not a role is already a model id. Pure. */
export function resolveModel(role: string, models: Record<string, string>): string {
  return Object.hasOwn(models, role) ? (models[role] ?? role) : role;
}

/** Names no person and no account: the address is under a domain that can never exist. */
export const DEFAULT_AUTHOR: CommitAuthor = {name: 'forger worker', email: 'worker@forger.invalid'};

export const DEFAULT_CONFIG: WorkloopConfig = {
  repo: null,
  worker_command: 'forger:auto-ticket',
  gates: '',
  base_branch: 'main',
  required_checks: [],
  harness: 'claude',
  allow_unguarded: false,
  sandbox: 'host',
  sandbox_image: null,
  sandbox_engine_image: null,
  sandbox_limits: {memory: '4g', cpus: 2, pids: 512, tmp: '1g'},
  worker: {env: [], author: DEFAULT_AUTHOR},
  credentials: {
    github: {source: 'env', variable: 'GH_TOKEN', read_variable: 'GH_READ_TOKEN', app_id_variable: 'FORGER_APP_ID', app_key_variable: 'FORGER_APP_PRIVATE_KEY'},
    model: {},
  },
  parallelism: 1,
  /**
   * P0 is the foundation. A subtle error there is both expensive and invisible,
   * so those tickets get the stronger model and a wider budget. A cap that
   * stops a ticket finishing costs more than the headroom it saves: the agent
   * commits, then dies before pushing/merging, leaving the backlog claiming
   * work that only exists on a local branch.
   */
  models: {fast: 'haiku', standard: 'sonnet', deep: 'opus'},
  model_by_priority: {
    P0: {model: 'deep', budget: 22.5},
    default: {model: 'standard', budget: 18.0},
  },
  model_prices: {},
  verifier: null,
  verify: {setup: null, ci_proves: [], generated: DEFAULT_GENERATED},
  /** Budget multiplier by declared effort; a truncated large ticket is worst. */
  effort_multiplier: {
    small: 1,
    medium: 1.5,
    large: 2.5,
  },
  limits: {
    timeoutMinutes: 45,
    killGraceSeconds: 30,
    maxConsecutiveFailures: 3,
    pauseBetweenIterations: 5000,
    pauseAfterFailure: 10000,
    maxStallIterations: 5,
    maxConsecutiveDeclines: 3,
    maxSetAside: 3,
    maxVerifyRounds: 2,
    engineChangedWaitSeconds: 180,
    networkGitTimeoutSeconds: 120,
  },
  paths: {
    backlog: `${FORGER_DIR}/backlog.json`,
    state: `${FORGER_DIR}/state.json`,
    log: `${FORGER_DIR}/work.log`,
    output: `${FORGER_DIR}/output`,
    halt: `${FORGER_DIR}/HALT`,
    lock: `${FORGER_DIR}/runner.lock`,
    events: `${FORGER_DIR}/events.jsonl`,
    declined: `${FORGER_DIR}/declined.json`,
    process: `${FORGER_DIR}/process.md`,
    verdicts: `${FORGER_DIR}/verdicts`,
    checks: `${FORGER_DIR}/checks.jsonl`,
    tmp: `${FORGER_DIR}/tmp`,
  },
  tracker: {kind: 'github', label: 'ready-for-agent', ignore: []},
  deps: {cooldown_days: 7, max_tickets: 5, bot_logins: ['dependabot[bot]', 'renovate[bot]']},
  supervise: DEFAULT_SUPERVISE,
  measures: {repeated_min_seconds: 30},
  criteria: {subjective_words: [], max_count: 12},
  guards: null,
  state: {home: 'local', branch: 'forger-state'},
  local_only: [],
  owners: [],
  intake: {start_without_approval: true, daily_replies: 10},
  skills: {},
  flavour: 'default',
  model_names: ['claude', 'anthropic', 'opus', 'sonnet', 'haiku', 'gpt', 'openai', 'gemini', 'llama', 'mistral'],
};

const LOGIN = /^(app\/)?[A-Za-z0-9][A-Za-z0-9_-]*(\[bot\])?$/;

function validateLoopLogins(logins: unknown): void {
  if (logins === undefined) return;
  if (!Array.isArray(logins) || !logins.every(l => typeof l === 'string' && LOGIN.test(l))) {
    throw new Error(`tracker.loop_logins must be a list of account names, got ${JSON.stringify(logins)}`);
  }
}

/**
 * The accounts whose pull requests are the loop's own: the one it runs as, its GitHub
 * App and those `tracker.loop_logins` names. None while neither of the first two is
 * known, so nothing is trusted on a failed read; an App's token has no user to read,
 * so the App alone is enough. Pure.
 */
export function loopAccounts(current: string, listed: string[] = [], app: string | null = null): string[] {
  const own = [current, app ?? ''].filter(a => a !== '');
  return own.length === 0 ? [] : [...own, ...listed];
}

/**
 * Whether a worker's GitHub token is the App's. Only a sandbox that leaves the host is
 * given one; on the host a worker uses the sign-in of `gh`. Pure.
 */
export function workerHasAppToken(config: Pick<WorkloopConfig, 'credentials' | 'sandbox'>): boolean {
  return config.credentials.github.source === 'app' && config.sandbox !== 'host';
}

/** Account names compare without case. Pure. */
export function isLoopAccount(author: string, accounts: string[]): boolean {
  return accounts.some(a => a.toLowerCase() === author.toLowerCase());
}

/** A worker count the loop can honour: a whole number of at least one. Pure. */
function validParallelism(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1;
}

/** A state setting the loop can honour: a known home and a usable branch name. Throws otherwise. Pure. */
function validateState(state: WorkloopConfig['state']): void {
  if (state.home !== 'local' && state.home !== 'branch') {
    throw new Error(`state.home must be "local" or "branch", got ${JSON.stringify(state.home)}`);
  }
  if (typeof state.branch !== 'string' || !/^[A-Za-z0-9._\/-]+$/.test(state.branch) || state.branch.startsWith('-')) {
    throw new Error(`state.branch must be a branch name, got ${JSON.stringify(state.branch)}`);
  }
  if (state.host_name !== undefined && (typeof state.host_name !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9 ._-]{0,62}[A-Za-z0-9])?$/.test(state.host_name))) {
    throw new Error(`state.host_name must be a short name of letters, digits, spaces, dots, dashes and underscores, got ${JSON.stringify(state.host_name)}`);
  }
}

/** Credential settings the run can honour: a known GitHub source and a known kind per harness. Throws otherwise. Pure. */
function validateCredentials(c: WorkloopConfig['credentials']): void {
  if (c.github.source !== 'env' && c.github.source !== 'app') {
    throw new Error(`credentials.github.source must be "env" or "app", got ${JSON.stringify(c.github.source)}`);
  }
  for (const [harness, kind] of Object.entries(c.model)) {
    if (kind !== 'api_key' && kind !== 'subscription') {
      throw new Error(`credentials.model.${harness} must be "api_key" or "subscription", got ${JSON.stringify(kind)}`);
    }
  }
}

const SIZE = /^[1-9][0-9]*[bkmg]?$/i;

function validateSandboxLimits(l: SandboxLimits): void {
  if (typeof l.memory !== 'string' || !SIZE.test(l.memory)) throw new Error(`sandbox_limits.memory must be a size such as "4g", got ${JSON.stringify(l.memory)}`);
  if (typeof l.tmp !== 'string' || !SIZE.test(l.tmp)) throw new Error(`sandbox_limits.tmp must be a size such as "1g", got ${JSON.stringify(l.tmp)}`);
  if (typeof l.cpus !== 'number' || !(l.cpus > 0)) throw new Error(`sandbox_limits.cpus must be a positive number, got ${JSON.stringify(l.cpus)}`);
  if (!Number.isInteger(l.pids) || l.pids < 1) throw new Error(`sandbox_limits.pids must be a positive integer, got ${JSON.stringify(l.pids)}`);
}

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function validateWorker(w: WorkloopConfig['worker']): void {
  if (!Array.isArray(w.env) || !w.env.every(v => typeof v === 'string' && VARIABLE_NAME.test(v))) throw new Error(`worker.env must be a list of variable names, got ${JSON.stringify(w.env)}`);
  const {name, email} = w.author;
  if (typeof name !== 'string' || name.trim() === '' || /[<>\n\r]/.test(name)) throw new Error(`worker.author.name must be a name on one line without < or >, got ${JSON.stringify(name)}`);
  if (typeof email !== 'string' || !/^[^\s<>]+$/.test(email)) throw new Error(`worker.author.email must be an email address, got ${JSON.stringify(email)}`);
}

function validateRequiredChecks(names: unknown): void {
  if (!Array.isArray(names) || !names.every(n => typeof n === 'string' && n.trim() !== '')) {
    throw new Error(`required_checks must be a list of check names, got ${JSON.stringify(names)}`);
  }
}

function validateDeps(d: WorkloopConfig['deps']): void {
  if (!Number.isInteger(d.cooldown_days) || d.cooldown_days < 0) throw new Error(`deps.cooldown_days must be a whole number of 0 or more, got ${JSON.stringify(d.cooldown_days)}`);
  if (!Number.isInteger(d.max_tickets) || d.max_tickets < 1) throw new Error(`deps.max_tickets must be a positive integer, got ${JSON.stringify(d.max_tickets)}`);
  if (d.advisory_command !== undefined && (typeof d.advisory_command !== 'string' || d.advisory_command.trim() === '')) throw new Error(`deps.advisory_command must be a command, got ${JSON.stringify(d.advisory_command)}`);
  if (!Array.isArray(d.bot_logins) || !d.bot_logins.every(l => typeof l === 'string' && LOGIN.test(l))) throw new Error(`deps.bot_logins must be a list of account names, got ${JSON.stringify(d.bot_logins)}`);
}

/**
 * Merge a partial user config over a base, one level deep for each nested
 * section so a user who overrides only `limits.timeoutMinutes` keeps every
 * other default. Pure - no I/O - so the merge logic is unit-testable.
 */
export function mergeConfig(
  user: WorkloopConfigInput,
  base: WorkloopConfig = DEFAULT_CONFIG
): WorkloopConfig {
  if (user.parallelism !== undefined && !validParallelism(user.parallelism)) {
    throw new Error(`parallelism must be a positive integer, got ${JSON.stringify(user.parallelism)}`);
  }
  if (user.required_checks !== undefined) validateRequiredChecks(user.required_checks);
  const state = {...base.state, ...(user.state ?? {})};
  validateState(state);
  const credentials = {
    github: {...base.credentials.github, ...(user.credentials?.github ?? {})},
    model: {...base.credentials.model, ...(user.credentials?.model ?? {})},
  };
  validateCredentials(credentials);
  const sandboxLimits = {...base.sandbox_limits, ...(user.sandbox_limits ?? {})};
  validateSandboxLimits(sandboxLimits);
  const worker = {...base.worker, ...(user.worker ?? {}), author: {...base.worker.author, ...(user.worker?.author ?? {})}};
  validateWorker(worker);
  const deps = {...base.deps, ...(user.deps ?? {})};
  validateDeps(deps);
  const daily: unknown = user.limits?.dailyBudget;
  if (daily !== undefined && !(typeof daily === 'number' && Number.isFinite(daily) && daily > 0)) {
    throw new Error(`limits.dailyBudget must be a number of US dollars above 0, got ${JSON.stringify(daily)}`);
  }
  const supervise = {...base.supervise, ...(user.supervise ?? {})};
  validateSupervise(supervise);
  const measures = {...base.measures, ...(user.measures ?? {})};
  if (typeof measures.repeated_min_seconds !== 'number' || !(measures.repeated_min_seconds >= 0)) {
    throw new Error(`measures.repeated_min_seconds must be a number of 0 or more, got ${JSON.stringify(measures.repeated_min_seconds)}`);
  }
  const criteria = {...base.criteria, ...(user.criteria ?? {})};
  if (!Number.isInteger(criteria.max_count) || criteria.max_count < 1) {
    throw new Error(`criteria.max_count must be a positive integer, got ${JSON.stringify(criteria.max_count)}`);
  }
  const intake = {...base.intake, ...(user.intake ?? {})};
  if (typeof intake.start_without_approval !== 'boolean') {
    throw new Error(`intake.start_without_approval must be true or false, got ${JSON.stringify(intake.start_without_approval)}`);
  }
  if (!Number.isInteger(intake.daily_replies) || intake.daily_replies < 0) {
    throw new Error(`intake.daily_replies must be a whole number of 0 or more, got ${JSON.stringify(intake.daily_replies)}`);
  }
  const verify = {...base.verify, ...(user.verify ?? {})};
  validateCiProves(verify.ci_proves);
  validateGenerated(verify.generated);
  return {
    ...base,
    ...user,
    state,
    credentials,
    models: {...base.models, ...(user.models ?? {})},
    model_prices: {...base.model_prices, ...(user.model_prices ?? {})},
    model_by_priority: {
      ...base.model_by_priority,
      ...(user.model_by_priority ?? {}),
    } as WorkloopConfig['model_by_priority'],
    effort_multiplier: {
      ...base.effort_multiplier,
      ...(user.effort_multiplier ?? {}),
    },
    verify,
    sandbox_limits: sandboxLimits,
    worker,
    limits: {...base.limits, ...(user.limits ?? {})},
    paths: {...base.paths, ...(user.paths ?? {})},
    tracker: mergeTracker(base.tracker, user.tracker),
    deps,
    supervise,
    measures,
    criteria,
    intake,
    release: user.release ? {files: user.release.files ?? [], changelog: user.release.changelog ?? 'CHANGELOG.md', pins: user.release.pins ?? []} : base.release,
    guards: user.guards ?? base.guards,
    skills: {...base.skills, ...(user.skills ?? {})},
    model_names: user.model_names ?? base.model_names,
  };
}

function mergeTracker(base: WorkloopConfig['tracker'], user: WorkloopConfigInput['tracker']): WorkloopConfig['tracker'] {
  const {jira, ...rest} = user ?? {};
  const merged = {...base, ...rest};
  validateLoopLogins(merged.loop_logins);
  return merged.kind === 'jira' || jira ? {...merged, jira: mergeJira(jira)} : merged;
}

/** Resolves every configured path to where this project keeps it (the legacy folder, until migrated). */
function resolvePaths(config: WorkloopConfig, projectRoot: string): WorkloopConfig {
  const layout = detectLayout(projectRoot);
  const paths = Object.fromEntries(Object.entries(config.paths).map(([k, v]) => [k, toPhysical(layout, v)])) as WorkloopConfig['paths'];
  return {...config, paths};
}

/** Read the project's `workloop.config.json`, merge it over the defaults, and resolve its paths. */
export function loadConfig(projectRoot: string): WorkloopConfig {
  const layout = detectLayout(projectRoot);
  const file = join(projectRoot, layout.dir, CONFIG_FILE);
  if (!existsSync(file)) return resolvePaths(mergeConfig({}), projectRoot);
  let user: WorkloopConfigInput;
  try {
    user = JSON.parse(readFileSync(file, 'utf-8')) as WorkloopConfigInput;
  } catch (e) {
    throw new Error(`Invalid ${layout.dir}/${CONFIG_FILE}: ${(e as Error).message}`);
  }
  const config = mergeConfig(user);
  const problems = jiraProblems(config.tracker);
  if (problems.length > 0) {
    throw new Error(`Invalid ${layout.dir}/${CONFIG_FILE}: the Jira settings have problems:\n${problems.map(p => `- ${p}`).join('\n')}`);
  }
  return resolvePaths(config, projectRoot);
}
