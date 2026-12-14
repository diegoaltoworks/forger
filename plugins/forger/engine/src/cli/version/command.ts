import {existsSync, readFileSync} from 'fs';

import {LOCK_PATH, isOlderVersion, parseLock, readEngineVersion} from '../../packs';
import {forgerPath} from '../../config';
import type {Command, CommandContext} from '../command';

export interface EngineFacts {
  version: string | null;
  folder: string;
  /** The folder the live runner's engine runs from, null when no runner is alive or it recorded none. */
  running_folder: string | null;
  /** The forger version the project's packs were installed from, null when the lock does not say. */
  packs_version: string | null;
  packs_older: boolean;
}

/** `--version` or `-V` with no value asks for the version; `release --write --version V` keeps taking one. */
export function versionArgs(argv: string[]): string[] {
  const asks = (a: string): boolean => a === '--version' || a === '-V';
  if (!argv.some(asks) || argv.find(a => !a.startsWith('-')) === 'release') return argv;
  return ['version', ...argv.filter(a => !asks(a) && a !== 'version')];
}

export function engineFacts(ctx: Pick<CommandContext, 'projectRoot' | 'pluginRoot'>, runningFolder: string | null): EngineFacts {
  const version = readEngineVersion(ctx.pluginRoot);
  const lockPath = forgerPath(ctx.projectRoot, LOCK_PATH);
  let packs: string | null = null;
  try {
    if (existsSync(lockPath)) packs = parseLock(readFileSync(lockPath, 'utf-8')).forger ?? null;
  } catch {
    packs = null;
  }
  return {version, folder: ctx.pluginRoot, running_folder: runningFolder, packs_version: packs, packs_older: packs !== null && version !== null && isOlderVersion(packs, version)};
}

export function engineLines(facts: EngineFacts): string[] {
  const lines = [`engine ${facts.version ?? 'unknown'} at ${facts.folder}`];
  if (facts.running_folder !== null) lines.push(`running engine at ${facts.running_folder}${facts.running_folder === facts.folder ? '' : ' (differs from the engine this command runs from)'}`);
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
    if (ctx.values.json) console.log(JSON.stringify({version: v, folder: ctx.pluginRoot}));
    else console.log(`${v ?? 'unknown'}\n${ctx.pluginRoot}`);
  },
};
