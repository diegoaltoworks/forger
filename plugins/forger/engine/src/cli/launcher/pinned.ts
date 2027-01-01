/**
 * One engine per project: a project names its version in a committed file, and
 * each named version has its own folder under `~/.forger/engines/`, by release
 * tag, which is never changed in place. Any engine that is started hands over
 * to the version the project names before it reads a command, so the hook
 * line, the command files, the launcher and the supervisor need no version of
 * their own.
 */

import {existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync} from 'fs';
import {homedir} from 'os';
import {join} from 'path';

import {forgerPath} from '../../config';
import {PLUGIN_ROOT_VAR, workerIdentity} from '../../loop';
import {readEngineVersion} from '../../packs';
import type {Shell} from './install';

const VERSION_FILE = '.forger/engine-version';

/** Set where the engine is a copy that is the only one there, as in a container: it hands over to nothing. */
const ENGINE_FIXED_VAR = 'FORGER_ENGINE_FIXED';

/** The commands that act on the machine, so a missing version can be installed from inside the project that names it. */
const MACHINE_COMMANDS = ['install', 'link', 'unlink'];

export function enginesFolder(home: string): string {
  return join(home, '.forger', 'engines');
}

export function versionPlugin(home: string, tag: string): string {
  return join(enginesFolder(home), tag, 'plugins', 'forger');
}

/** `0.1.2` or `v0.1.2` as the release tag; null for anything else, which also keeps a path out of the folder name. */
export function releaseTag(text: string): string | null {
  const m = /^v?(\d+\.\d+\.\d+)$/.exec(text.trim());
  return m ? `v${m[1]}` : null;
}

/** What the project's version file holds, trimmed; null when there is no file. */
export function namedEngine(projectRoot: string): string | null {
  const file = forgerPath(projectRoot, VERSION_FILE);
  return existsSync(file) ? readFileSync(file, 'utf-8').trim() : null;
}

export type EngineChoice = {kind: 'stay'} | {kind: 'hand-over'; folder: string} | {kind: 'refuse'; message: string};

export interface ChoiceFacts {
  command: string | undefined;
  env: Record<string, string | undefined>;
  /** The plugin folder of the engine that was started, with links followed. */
  running: string;
  named: string | null;
  home: string;
  /** The plugin folder with links followed when it holds an engine, else null. */
  engineAt: (folder: string) => string | null;
}

/** The commands that run or judge one project's work: what they start keeps their engine, so a branch under test cannot pick another. */
const HOLDING_COMMANDS = ['run', 'verify', 'merge'];

/** Which engine runs this command. A worker keeps the engine that started it. Pure. */
export function chooseEngine(f: ChoiceFacts): EngineChoice {
  if (workerIdentity(f.env) !== null || f.env[ENGINE_FIXED_VAR] || MACHINE_COMMANDS.includes(f.command ?? '')) return {kind: 'stay'};
  const to = (folder: string): EngineChoice => (folder === f.running ? {kind: 'stay'} : {kind: 'hand-over', folder});
  if (f.named === null) {
    if (!f.running.startsWith(enginesFolder(f.home) + '/')) return {kind: 'stay'};
    const shared = f.engineAt(join(f.home, '.forger', 'engine', 'plugins', 'forger'));
    return shared === null ? {kind: 'stay'} : to(shared);
  }
  const tag = releaseTag(f.named);
  if (tag === null) return {kind: 'refuse', message: `forger: ${VERSION_FILE} must hold one release tag, such as v1.2.3; it holds "${f.named}"`};
  const found = f.engineAt(versionPlugin(f.home, tag));
  if (found !== null) return to(found);
  return {kind: 'refuse', message: `forger: this project names engine ${tag} (${VERSION_FILE}), which is not installed. Install it: bun "${join(f.running, 'bin', 'work.ts')}" install --engine ${tag}`};
}

function engineAt(folder: string): string | null {
  return existsSync(join(folder, 'bin', 'work.ts')) ? realpathSync(folder) : null;
}

/**
 * Runs the command in the engine the project names. True when that engine took
 * over or the command was refused, so the caller does nothing more. The other
 * engine is loaded into this process, which keeps the pid, the signals and
 * stdin the caller knows.
 */
export async function handOver(running: string, argv: string[], projectRoot: () => string): Promise<boolean> {
  let named: string | null = null;
  try {
    named = namedEngine(projectRoot());
  } catch {
    // Outside a project there is no version to name.
  }
  const command = argv.find(a => !a.startsWith('-'));
  const choice = chooseEngine({command, env: process.env, running: realpathSync(running), named, home: process.env.HOME || homedir(), engineAt});
  if (choice.kind === 'refuse') {
    console.error(choice.message);
    process.exitCode = 1;
    return true;
  }
  if (HOLDING_COMMANDS.includes(command ?? '')) process.env[ENGINE_FIXED_VAR] = '1';
  if (choice.kind === 'stay') return false;
  process.env[PLUGIN_ROOT_VAR] = choice.folder;
  await import(join(choice.folder, 'bin', 'work.ts'));
  return true;
}

export type VersionInstall = {ok: true; version: string; folder: string; action: 'installed' | 'unchanged'} | {ok: false; error: string};

/** Clones one release into its own folder. A folder that is there is left alone, and no other folder is written. */
export function installVersion(sh: Shell, home: string, repoUrl: string, wanted: string): VersionInstall {
  const tag = releaseTag(wanted);
  if (tag === null) return {ok: false, error: `--engine takes a release tag, such as v1.2.3; got "${wanted}"`};
  const folder = join(enginesFolder(home), tag);
  const done = (action: 'installed' | 'unchanged'): VersionInstall => ({ok: true, version: tag.slice(1), folder, action});
  if (existsSync(join(versionPlugin(home, tag), 'bin', 'work.ts'))) return done('unchanged');
  if (existsSync(folder)) return {ok: false, error: `${folder} exists and holds no engine; move it away and run this again`};
  // Cloned beside the target and renamed, so a clone that stopped half way is never taken for an installed version.
  const partial = `${folder}.partial-${process.pid}`;
  mkdirSync(enginesFolder(home), {recursive: true});
  try {
    if (sh(['git', 'clone', '--depth', '1', '--branch', tag, repoUrl, partial]).exitCode !== 0) return {ok: false, error: `Could not clone ${tag}; nothing was installed.`};
    const read = readEngineVersion(join(partial, 'plugins', 'forger'));
    if (read !== tag.slice(1)) return {ok: false, error: `The clone of ${tag} reads as ${read ?? 'no version'}; nothing was installed.`};
    renameSync(partial, folder);
  } finally {
    rmSync(partial, {recursive: true, force: true});
  }
  return done('installed');
}
