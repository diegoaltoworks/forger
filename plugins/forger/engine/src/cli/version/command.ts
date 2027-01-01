import {existsSync, readFileSync} from 'fs';

import {homedir} from 'os';
import {join} from 'path';

import {LOCK_PATH, installedForger, isOlderVersion, parseLock, readEngineVersion, type EngineAt} from '../../packs';
import {forgerPath} from '../../config';
import type {Command, CommandContext} from '../command';
import {namedEngine, releaseTag} from '../launcher';

export interface EngineFacts {
  version: string | null;
  folder: string;
  /** The release tag the project names for its engine, null when it names none. */
  project_version: string | null;
  /** The folder the live runner's engine runs from, null when no runner is alive or it recorded none. */
  running_folder: string | null;
  /** The forger version the project's packs were installed from, null when the lock does not say. */
  packs_version: string | null;
  packs_older: boolean;
  /** The engine the project's hook line resolves to in this session. */
  hook: EngineAt | null;
  /** The forger plugin the harness has installed. */
  plugin: EngineAt | null;
  /** One line when the engines that matter are not one version. */
  warning: string | null;
}

/** `--version` or `-V` with no value asks for the version; `release --write --version V` and `install --version V` keep taking one. */
export function versionArgs(argv: string[]): string[] {
  const asks = (a: string): boolean => a === '--version' || a === '-V';
  if (!argv.some(asks) || ['release', 'install'].includes(argv.find(a => !a.startsWith('-')) ?? '')) return argv;
  return ['version', ...argv.filter(a => !asks(a) && a !== 'version')];
}

/** The folder the hook line runs the engine from: the plugin variable when set, else the project's own plugin folder. */
function hookEngine(projectRoot: string, env: Record<string, string | undefined>): EngineAt | null {
  const folder = env.FORGER_PLUGIN_ROOT || join(projectRoot, 'plugins', 'forger');
  const version = readEngineVersion(folder);
  return version === null ? null : {folder, version};
}

export function engineFacts(ctx: Pick<CommandContext, 'projectRoot' | 'pluginRoot' | 'deps'>, runningFolder: string | null): EngineFacts {
  const env = ctx.deps.env ?? process.env;
  const version = readEngineVersion(ctx.pluginRoot);
  const hook = hookEngine(ctx.projectRoot, env);
  const plugin = installedForger(env.HOME || homedir());
  const running = runningFolder === null ? null : readEngineVersion(runningFolder);
  const seen = [['runner', running], ['hook', hook?.version ?? null], ['plugin', plugin?.version ?? null], ['this command', version]].filter((p): p is [string, string] => p[1] !== null);
  const warning = new Set(seen.map(p => p[1])).size > 1 ? `engines differ: ${seen.map(([who, v]) => `${who} ${v}`).join(', ')}` : null;
  const lockPath = forgerPath(ctx.projectRoot, LOCK_PATH);
  let packs: string | null = null;
  try {
    if (existsSync(lockPath)) packs = parseLock(readFileSync(lockPath, 'utf-8')).forger ?? null;
  } catch {
    packs = null;
  }
  const named = namedEngine(ctx.projectRoot);
  const project = named === null ? null : (releaseTag(named) ?? named);
  return {version, folder: ctx.pluginRoot, project_version: project, running_folder: runningFolder, packs_version: packs, packs_older: packs !== null && version !== null && isOlderVersion(packs, version), hook, plugin, warning};
}

export function projectVersionLine(named: string | null): string {
  return named === null ? 'the project names no engine version: it uses the shared engine' : `the project names engine ${named}`;
}

export function engineLines(facts: EngineFacts): string[] {
  const lines = [`engine ${facts.version ?? 'unknown'} at ${facts.folder}`, projectVersionLine(facts.project_version)];
  if (facts.running_folder !== null) lines.push(`running engine at ${facts.running_folder}${facts.running_folder === facts.folder ? '' : ' (differs from the engine this command runs from)'}`);
  if (facts.hook !== null) lines.push(`hook engine ${facts.hook.version ?? 'unknown'} at ${facts.hook.folder}`);
  if (facts.plugin !== null) lines.push(`plugin ${facts.plugin.version ?? 'unknown'} at ${facts.plugin.folder}`);
  if (facts.warning !== null) lines.push(`! ${facts.warning}`);
  if (facts.packs_version !== null) lines.push(`packs installed from forger ${facts.packs_version}${facts.packs_older ? '; run setup --upgrade' : ''}`);
  return lines;
}

export const version: Command = {
  name: 'version',
  needs: 'none',
  flags: ['json'],
  help: '  version [--json] Print the engine version and the plugin folder it runs from (also --version, -V)',
  run(ctx) {
    const v = readEngineVersion(ctx.pluginRoot);
    if (ctx.values.json) ctx.out(JSON.stringify({version: v, folder: ctx.pluginRoot}));
    else ctx.out(`${v ?? 'unknown'}\n${ctx.pluginRoot}`);
  },
};
