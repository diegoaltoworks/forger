/**
 * The harness seam: everything about running forger's worker that differs
 * between agent tools. The loop is written against `AgentRunner`, built from
 * a `Harness`; setup installs a harness's commands through it. Each harness is
 * an adapter (see adapters/). The decisions here are pure, so each adapter is
 * table-tested without spawning anything.
 */

import type {ModelPrice} from '../config';

import type {AgentRunOptions} from './agent';

interface SpawnSpec {
  command: string;
  args: string[];
  /** Text written to the worker's stdin, when the harness reads its prompt there. */
  input?: string;
}

/**
 * The variables a harness's CLI reads its model credential from, by kind. `subscription` is null when the
 * CLI documents no variable for a subscription token (its sign-in is a cached file, or it has none), so
 * the choice is refused and not guessed. An `api_key` list holds every variable the CLI accepts.
 */
interface HarnessCredentials {
  api_key: string[];
  subscription: string | null;
  /** How the owner makes a credential for headless use, said by `setup`. */
  howTo: string;
}

/** What a harness says of the model ids it takes; a harness that says nothing is not checked. */
interface HarnessModels {
  /** The form an id takes, in words, for a problem to quote. */
  form: string;
  /** Whether `id` is in that form. */
  accepts(id: string): boolean;
  /** The command that prints the catalogue of ids the harness can run, one on a line. */
  listing: string;
}

export interface Harness {
  id: string;
  credentials: HarnessCredentials;
  /**
   * What the harness's headless output reports of usage: `cap` when the harness enforces the budget
   * itself, `cost` when the output states USD, `tokens` when it states token counts only (the cost then
   * needs a price from the config), `none` when it states nothing and the worker runs under the timeout alone.
   */
  usage: 'cap' | 'cost' | 'tokens' | 'none';
  /**
   * The spend, in USD, the harness's own output reports so far, or null when it states none.
   * A `tokens` harness prices the counts with `price`, and states none without one.
   */
  spentUsd?(output: string, price?: ModelPrice): number | null;
  /** The worker's own words, decoded from a structured output stream, when the harness prints one. */
  plainText?(output: string): string;
  /** The harness's own error read from its output, or null when it printed none. */
  error?(output: string): string | null;
  /** Whether the harness loads forger's plugin from a directory for one session, and so takes its commands from the engine's root and not from files `setup` wrote. */
  sessionPlugin: boolean;
  /** Whether `spawn` can start a session that only reads (`AgentRunOptions.noWrite`); absent means it cannot. */
  noWrite?: boolean;
  /** How the worker is started headless for one iteration. */
  spawn(opts: AgentRunOptions): SpawnSpec;
  /**
   * Where the packaged command `name` is installed, relative to the project,
   * or null when the harness installs commands through its own plugin system.
   */
  commandPath(name: string): string | null;
  /** The variable the source commands use for the plugin root; `packageCommand` names it, so a packaged file holds no path. */
  pluginRootVar: string;
  /** The source command text in this harness's format; `name` is the command's file name without extension. */
  packageCommand(source: string, name?: string): string;
  /** The form of the ids the harness takes and where it lists them; absent when not known. */
  models?: HarnessModels;
  /** Where the harness reads a project's tool-call hooks, or null when it has none forger can install into. */
  hooks: HarnessHooks | null;
}

export interface HarnessHooks {
  /** The settings file, relative to the project. */
  path: string;
  /** Whether the settings text already runs forger's hook. */
  installed(settings: string | null): boolean;
  /** Whether the settings run the hook only through a line that refuses a worker's call when the hook cannot run. */
  failsClosed(settings: string | null): boolean;
  /** The settings with forger's hook command added; text that already runs it comes back unchanged, except a hook command that is exactly the earlier line, which gets the new line in its place. */
  install(settings: string | null, command: string): string;
}
