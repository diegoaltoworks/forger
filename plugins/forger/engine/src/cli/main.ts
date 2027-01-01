/**
 * CLI entry. Finds the consumer repo root (nearest ancestor holding forger's
 * folder), loads its config, and dispatches to the command named on the
 * command line. This is the composition root: the only place the real command
 * runner and agent spawn are handed to the core.
 */

import {countedAgent} from './spend';
import {homedir} from 'os';
import {realpathSync} from 'fs';
import {join, resolve} from 'path';
import {parseArgs} from 'util';

import {
  agentFor, execCapture, execNotify, ffmpegGifEncoder, gitStateStore, localStateFor, localStateStore, playwrightAuditor, playwrightRecorder, playwrightScreenshotter, sandboxFor, shellAppServer, slcrProvider, staticAppServer,
  sandboxSite, appLoginReader, execRunner, execProbe, findHarness, configureNetworkGit,
} from '../adapters';
import type {Backlog} from '../backlog';
import {detectLayout, isProjectRoot, legacyWarning, loadConfig, resolveProjectRoot, type WorkloopConfig} from '../config';
import {AutomationRunner, DEFAULT_LEASE_TTL_SECONDS, Logger, StatusIssueHalt, leaseIdentity, pathCleaner, type LeaseSettings} from '../loop';
import {capturing, type StateStore} from '../ports';
import {listCollectionRoots, listInstalledSkills, workerCommandsSource} from '../packs';
import {openTracker} from '../tracker';
import {STAGES, type Adapters, type CliDeps, type CommandContext, type Stage} from './command';
import {FLAGS} from './flags';
import {installArgs} from './launcher';
import {handOver} from './launcher/pinned';
import {releaseArgs} from '../supervisor';
import {versionArgs} from './version/command';
import {openBacklog} from './open-backlog';
import {storedPlanFor} from './pipeline';
import {readSupervisor} from './supervise/lease';
import {renderCommandHelp} from './help';
import {COMMANDS, findCommand, nearestName, renderHelp} from './registry';
import {openPrPorts} from './recover';

const ADAPTERS: Adapters = {
  agentFor, execCapture, execNotify, ffmpegGifEncoder, gitStateStore, localStateFor, localStateStore, playwrightAuditor, playwrightRecorder, playwrightScreenshotter, sandboxFor, shellAppServer, slcrProvider, staticAppServer,
};

/** The git top-level of a directory, or null when it is not inside a repository. */
function gitTopLevel(dir: string): string | null {
  const out = Bun.spawnSync(['git', 'rev-parse', '--show-toplevel'], {cwd: dir, stdout: 'pipe', stderr: 'ignore'});
  const top = out.exitCode === 0 ? out.stdout.toString().trim() : '';
  return top ? realpathSync(top) : null;
}

/** The git top-level of `start`; outside a repository, the nearest ancestor holding forger's folder. Never the home directory. */
export function findProjectRoot(start: string = process.cwd(), home: string = homedir()): string {
  const root = resolveProjectRoot(start, {gitTop: gitTopLevel(start), home: realpathSync(home), isRoot: isProjectRoot});
  if (root === null) throw new Error('Could not find a git repository or a .forger directory in this or any parent directory');
  return root;
}

/** The lease identity of this engine when the state lives on the branch; none for the local store. */
function leaseSettingsFor(config: WorkloopConfig): LeaseSettings | undefined {
  if (config.state.home !== 'branch') return undefined;
  return {...leaseIdentity(config.state.host_name), ttlSeconds: DEFAULT_LEASE_TTL_SECONDS};
}

/** Timeouts are printed to stderr, so a command's `--json` answer stays clean, and kept in the work log. */
function limitNetworkGit(projectRoot: string, config: WorkloopConfig): void {
  const logger = new Logger(join(projectRoot, config.paths.log), line => console.error(line));
  configureNetworkGit({
    limitSeconds: config.limits.networkGitTimeoutSeconds,
    log: message => {
      try {
        logger.log('WARN', message);
      } catch {
        // The log's folder is missing: the line on stderr is all there is, and the command goes on.
      }
    },
  });
}

export function contextFor(base: Pick<CommandContext, 'values' | 'positionals' | 'deps' | 'pluginRoot' | 'installedSkills' | 'collectionRoots'>, atRoot?: string): CommandContext {
  let root: string | undefined = atRoot;
  let config: WorkloopConfig | undefined;
  let backlog: Backlog | undefined;
  let runner: AutomationRunner | undefined;
  let store: StateStore | undefined;
  let appLogin: (() => string | null) | undefined;
  const ctx: CommandContext = {
    ...base,
    out: text => console.log(text),
    err: text => console.error(text),
    setExitCode: code => {
      process.exitCode = code;
    },
    adapters: ADAPTERS,
    run: () => base.deps.run ?? execRunner(ctx.projectRoot),
    capture: () => (base.deps.run ? capturing(base.deps.run) : execCapture(ctx.projectRoot)),
    at: path => contextFor(base, path),
    commandHelp: () => Object.fromEntries(COMMANDS.map(c => [c.name, c.help])),
    appLogin: () => (appLogin ??= appLoginReader(ctx.config.credentials.github, base.deps.env ?? process.env, ctx.err))(),
    tracker: () => openTracker(ctx.config, ctx.run(), ctx.capture(), pathCleaner(ctx.projectRoot)),
    get projectRoot() {
      return (root ??= findProjectRoot());
    },
    get config() {
      if (!config) {
        const warning = legacyWarning(detectLayout(ctx.projectRoot));
        if (warning) console.error(warning);
        config = loadConfig(ctx.projectRoot);
        limitNetworkGit(ctx.projectRoot, config);
      }
      return config;
    },
    get backlog() {
      return (backlog ??= openBacklog(ctx.projectRoot, ctx.config, base.deps.run, ctx.tracker, ctx.appLogin));
    },
    get stateStore() {
      if (base.deps.stateStore) return base.deps.stateStore;
      const from = base.values.from ?? ctx.config.state.home;
      if (from !== 'local' && from !== 'branch') throw new Error('--from must be local or branch');
      return (store ??= from === 'branch' ? gitStateStore({repo: ctx.projectRoot, branch: ctx.config.state.branch, tmpDir: join(ctx.projectRoot, ctx.config.paths.tmp)}) : localStateFor(ctx.projectRoot, ctx.config));
    },
    get runner() {
      const box = sandboxFor(ctx.config.sandbox, execCapture(ctx.projectRoot), sandboxSite(ctx.config, ctx.projectRoot, ctx.pluginRoot));
      return (runner ??= new AutomationRunner(ctx.projectRoot, ctx.config, ctx.backlog, {stateStore: ctx.stateStore, lease: leaseSettingsFor(ctx.config), gitRunner: execRunner(ctx.projectRoot), gitCapture: execCapture(ctx.projectRoot), probeRunner: execProbe, sandbox: box, agent: countedAgent(ctx, agentFor(findHarness(ctx.config.harness), ctx.config.model_prices, box)), pluginRoot: ctx.pluginRoot, workerCommands: root => workerCommandsSource(findHarness(ctx.config.harness), ctx.pluginRoot, root), resolvePlan: ticket => storedPlanFor(ctx, ticket), openPr: openPrPorts(ctx), haltTracker: ctx.tracker().queue === 'tracker' ? new StatusIssueHalt(ctx.tracker()) : undefined, supervised: () => readSupervisor(ctx) !== null}));
    },
  };
  return ctx;
}

/** Reach a stage in order, so an earlier stage's error wins whatever the command reads first. */
function reach(ctx: CommandContext, stage: Stage): void {
  const at = STAGES.indexOf(stage);
  if (at >= STAGES.indexOf('root')) void ctx.projectRoot;
  if (at >= STAGES.indexOf('config')) void ctx.config;
  if (at >= STAGES.indexOf('loop')) void ctx.runner;
}

/** The usage error as the lines to print: what was wrong, the nearest known name when one is close, and where help is. */
function usageError(what: string, name: string, known: readonly string[], prefix = ''): string {
  const near = nearestName(name, known);
  return [`forger: unknown ${what} ${prefix}${name}`, ...(near ? [`Did you mean ${prefix}${near}?`] : []), 'Run forger --help to see the commands.'].join('\n');
}

/** An error that reached the entry point: one line, with the stack only when debugging. */
export function unexpectedError(err: unknown, debug: boolean): string {
  const message = err instanceof Error ? err.message : String(err);
  const line = `forger: ${message.split('\n')[0]}`;
  return debug && err instanceof Error && err.stack ? `${line}\n${err.stack}` : line;
}

const PLUGIN_ROOT = resolve(import.meta.dir, '../../..');

/** A project may name another engine version than this one; that engine then runs the command. */
function handedToNamedEngine(): Promise<boolean> {
  return handOver(PLUGIN_ROOT, process.argv.slice(2), () => findProjectRoot());
}

/** What `bin/work.ts` runs: an error nothing caught becomes one line on stderr and a failing exit code. */
export async function entry(run: () => Promise<void> = main, env: Record<string, string | undefined> = process.env, handedOver: () => Promise<boolean> = handedToNamedEngine): Promise<void> {
  try {
    if (await handedOver()) return;
    await run();
  } catch (err) {
    console.error(unexpectedError(err, env.FORGER_DEBUG === '1'));
    process.exitCode = 1;
  }
}

export async function main(argv: string[] = process.argv.slice(2), deps: CliDeps = {}): Promise<void> {
  let parsed: ReturnType<typeof parseArgs<{options: typeof FLAGS; allowPositionals: true}>>;
  try {
    parsed = parseArgs({args: versionArgs(releaseArgs(installArgs(argv))), options: FLAGS, allowPositionals: true});
  } catch (err) {
    const unknown = (err as {code?: string}).code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? /Unknown option '--?([^']+)'/.exec((err as Error).message)?.[1] : undefined;
    if (unknown === undefined) throw err;
    console.error(usageError('option', unknown, Object.keys(FLAGS), '--'));
    process.exitCode = 2;
    return;
  }
  const {values, positionals} = parsed;

  const asked = positionals[0] === 'help' ? positionals[1] : values.help ? positionals[0] : undefined;
  if (positionals[0] === 'help' || values.help) {
    if (asked === undefined) {
      console.log(renderHelp());
      return;
    }
    const target = findCommand(asked);
    if (!target) {
      console.error(usageError('command', asked, COMMANDS.map(c => c.name)));
      process.exitCode = 2;
      return;
    }
    console.log(renderCommandHelp(target));
    return;
  }

  const name = positionals[0] || 'status';
  const ctx = contextFor({
    values,
    positionals,
    deps,
    pluginRoot: deps.pluginRoot ?? PLUGIN_ROOT,
    installedSkills: deps.installedSkills ?? (() => listInstalledSkills(homedir(), process.cwd())),
    collectionRoots: deps.collectionRoots ?? (() => listCollectionRoots(homedir())),
  });
  const command = findCommand(name);
  if (!command) {
    console.error(usageError('command', name, COMMANDS.map(c => c.name)));
    process.exitCode = 2;
    return;
  }
  reach(ctx, command.needs);
  await command.run(ctx);
}
