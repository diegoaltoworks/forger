/**
 * The shape of one CLI command and what it is handed. A command declares the
 * stage it needs; the context reaches that stage before the handler runs, in
 * the order root, config, backlog, runner, so a command fails the same way
 * whichever of them it reads.
 */

import type {Backlog} from '../backlog';
import type {GithubApi} from '../adapters';
import type {WorkloopConfig} from '../config';
import type {AutomationRunner} from '../loop';
import type {AgentRunner, CapturingRunner, CommandRunner, Sandbox, StateStore, Tracker} from '../ports';
import type {Group} from './help';
import type {FlagName, Values} from './flags';

export interface CliDeps {
  run?: CommandRunner | undefined;
  /** Stands in for the harness's agent, so a command that spawns one can be tested. */
  agent?: AgentRunner;
  /** Stands in for GitHub's API, which the verify status is posted through as the project's app. */
  githubApi?: GithubApi | undefined;
  /** Stands in for the configured sandbox the verifier runs a pull request's commands in. */
  sandbox?: Sandbox | undefined;
  /** Stands in for the store the loop's state is read from. */
  stateStore?: StateStore;
  /** Stands in for the plugin folder the engine runs from. */
  pluginRoot?: string | undefined;
  /** Stands in for the standard input `hook` reads its tool call from. */
  stdin?: (() => string) | undefined;
  /** Stands in for the process environment a command reads the worker's identity from. */
  env?: Record<string, string | undefined> | undefined;
  /** Stands in for the pause between two looks at the engine's checkout. */
  sleep?: ((ms: number) => Promise<void>) | undefined;
  installedSkills?: (() => string[]) | undefined;
  collectionRoots?: (() => string[]) | undefined;
  /** Starts this command again with the same arguments and returns its exit code; the real one spawns a child with the same stdio. */
  restart?: () => number;
  /** Runs one of this engine's commands in a repository and waits for it; the real one spawns the plugin's CLI there. */
  engine?: (repo: string, args: string[]) => {exitCode: number; stdout: string; stderr: string};
  /** Runs one program with its arguments, optionally in a folder, and waits for it; the real one spawns it. `install` runs git and the harness's plugin commands through it. */
  shell?: (argv: string[], cwd?: string) => {exitCode: number; stdout: string; stderr: string};
  /** Registers what ends a long-running command; the real one listens for SIGTERM and SIGINT. */
  onStop?: (handler: (signal: string) => void) => void;
  /** Stands in for the clock, in milliseconds. */
  now?: () => number;
  /** Stands in for the host's platform, which decides the service definition `supervise --unit` prints and how `--detach` starts. */
  platform?: string;
  /** Stands in for the home directory: the service definition and its environment file are written under it, and the harness's plugin record is read from it. */
  home?: string | undefined;
  /** Runs a host service command (systemctl, launchctl, loginctl, systemd-run) or reads a host fact with `cat`; the real one spawns it. */
  service?: ((argv: string[]) => {exitCode: number; stdout: string; stderr: string}) | undefined;
  /** Starts a command in a new session and returns its pid; the real one spawns a detached process. `--detach` puts `systemd-run` in front of it where it uses a scope. */
  spawnSession?: ((argv: string[], cwd: string) => number) | undefined;
}

/** none: runs anywhere; root: needs the consumer repo; config: and its config; loop: and the backlog and runner. */
export type Stage = 'none' | 'root' | 'config' | 'loop';

export const STAGES: Stage[] = ['none', 'root', 'config', 'loop'];

/** The adapter factories a command builds from; a test hands in fakes. */
export type Adapters = Pick<
  typeof import('../adapters'),
  | 'agentFor'
  | 'execCapture'
  | 'execNotify'
  | 'ffmpegGifEncoder'
  | 'gitStateStore'
  | 'localStateFor'
  | 'localStateStore'
  | 'playwrightAuditor'
  | 'playwrightRecorder'
  | 'playwrightScreenshotter'
  | 'sandboxFor'
  | 'shellAppServer'
  | 'slcrProvider'
  | 'staticAppServer'
>;

export interface CommandContext {
  values: Values;
  positionals: string[];
  deps: CliDeps;
  pluginRoot: string;
  installedSkills: () => string[];
  collectionRoots: () => string[];
  /** Prints to the terminal's standard output. */
  out(text: string): void;
  /** Prints to the terminal's standard error. */
  err(text: string): void;
  /** Sets the code the process ends with; the command goes on. */
  setExitCode(code: number): void;
  readonly adapters: Adapters;
  /** The injected runner, else real git and gh in the project root. */
  run(): CommandRunner;
  /** The same runner keeping stderr and the exit code, for a caller that must tell a refusal from an empty answer. */
  capture(): CapturingRunner;
  /** The same command's context in the repository at this path. */
  at(projectRoot: string): CommandContext;
  /** The account the project's GitHub App opens pull requests as; null when it has no App or its name cannot be read. */
  appLogin(): string | null;
  /** The tracker for the configured kind, over the runners above. */
  tracker(): Tracker;
  readonly projectRoot: string;
  readonly config: WorkloopConfig;
  /** Where the state record and events are read from: files beside the engine, or with `--from branch` the state branch of a clone. */
  readonly stateStore: StateStore;
  readonly backlog: Backlog;
  /** Each engine command with its lines of the usage text. */
  commandHelp(): Record<string, string>;
  readonly runner: AutomationRunner;
}

export interface Command {
  name: string;

  needs: Stage;
  flags: FlagName[];
  /** The command's lines in the usage text, verbatim. */
  help: string;
  run(ctx: CommandContext): void | Promise<void>;
}

/** A registered command: the command with its place in the overview `forger --help` prints. */
export interface ListedCommand extends Command {
  /** One sentence. */
  summary: string;
  group: Group;
}
