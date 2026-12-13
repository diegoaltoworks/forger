/**
 * `verify` and `merge` are new processes that load the engine from the folder
 * it sits in. When that folder is a git work tree with uncommitted changes, a
 * verdict or a merge would come from code nobody reviewed, so both refuse.
 */

import {createHash} from 'crypto';
import {readdirSync, readFileSync} from 'fs';
import {join, relative} from 'path';

import type {CommandRunner} from '../ports';
import {PLUGIN_ROOT_VAR, WORKER_ROLE_VAR} from './worker-env';

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** The paths `git status --porcelain` lists, unquoted; a renamed file is listed by its new path. */
export function changedPaths(porcelain: string): string[] {
  return porcelain
    .split('\n')
    .filter(l => l.trim() !== '')
    .map(l => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''));
}

/** What the guard reports for an engine that is no checkout and has no recorded hash to compare with. */
export const ENGINE_UNCHECKABLE = 'engine files (not a git checkout and no hash recorded at start: cannot be checked)';
/** What it reports for a plain copy whose files differ from the hash recorded at start. */
export const ENGINE_COPY_CHANGED = 'engine files (differ from the hash recorded at start)';

/** A content hash of the files under `root`, by relative path and bytes; `node_modules` and `.git` are left out. */
export function engineHash(root: string): string {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, {withFileTypes: true})) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else if (e.isFile()) files.push(path);
    }
  };
  walk(root);
  const hash = createHash('sha256');
  for (const f of files.sort()) hash.update(`${relative(root, f)}\0`).update(readFileSync(f)).update('\0');
  return hash.digest('hex');
}

/**
 * Uncommitted changes at or under the engine's root: a changed tracked file or a
 * new file git does not ignore. Where the root is not in a git work tree the files
 * are compared with `recordedHash`, the hash taken at start: a difference is a
 * change, and no hash is a change too, because the engine cannot be checked.
 */
export function engineChanges(run: CommandRunner, pluginRoot: string, recordedHash: string | null = null): string[] {
  let checkout: boolean;
  try {
    // Git answers 'true' inside a work tree and fails outside one; 'false' is its answer inside a .git folder.
    checkout = run(`git -C ${quote(pluginRoot)} rev-parse --is-inside-work-tree`).trim() !== 'false';
  } catch {
    checkout = false;
  }
  if (!checkout) {
    if (!recordedHash) return [ENGINE_UNCHECKABLE];
    try {
      return engineHash(pluginRoot) === recordedHash ? [] : [ENGINE_COPY_CHANGED];
    } catch {
      return [ENGINE_UNCHECKABLE];
    }
  }
  try {
    return changedPaths(run(`git -C ${quote(pluginRoot)} status --porcelain --untracked-files=all -- .`));
  } catch {
    return [];
  }
}

/** The pause between two looks at the engine's checkout while a command waits for it to clear. */
export const ENGINE_LOOK_PAUSE_MS = 5000;

/**
 * Looks at the engine's changes, and while there are some looks again after each
 * pause, up to `waitSeconds`. Returns what the last look found: empty when the
 * changes went within the wait. The pause is passed in so no test waits in real time.
 */
export async function awaitCleanEngine(look: () => string[], sleep: (ms: number) => Promise<void>, waitSeconds: number, pauseMs: number = ENGINE_LOOK_PAUSE_MS): Promise<string[]> {
  let paths = look();
  let waited = 0;
  while (paths.length > 0 && waited < waitSeconds * 1000) {
    const step = Math.min(pauseMs, waitSeconds * 1000 - waited);
    await sleep(step);
    waited += step;
    paths = look();
  }
  return paths;
}

/** What a refused `verify` or `merge` says: the paths, whose cause it is, and that the caller stops without declining. */
export function engineChangedMessage(command: string, paths: string[]): string {
  return `${command}: refused. The engine this command runs from has uncommitted changes, and a verdict or a merge from a changed engine does not count: ${paths.join(', ')}. The cause is the engine's checkout, not the ticket. The checkout is not yours to repair: do not touch it and do not decline the ticket; stop and say so`;
}

/**
 * Why the loop halts for an iteration whose ticket has an `engine_changed` event
 * (its reason is `<command>: <paths>`); null when it has none. Read from the
 * recorded event, not from what the worker said.
 */
export function engineChangedHalt(events: {event: string; iteration: number; ticket: string | null; reason: string | null}[], iteration: number, ticket: string | null): string | null {
  const hit = events.filter(e => e.event === 'engine_changed' && e.iteration === iteration && e.ticket === ticket).pop();
  if (!hit) return null;
  return `${hit.reason ?? 'verify or merge'} was refused: the engine's checkout has uncommitted changes. Commit or discard the changes in the engine's checkout, then resume. "${ticket ?? 'the ticket'}" is not set aside and keeps its label and its open PR.`;
}

export interface OtherEngine {
  /** The root of the engine that started the worker. */
  startedBy: string;
  /** The root the command runs from. */
  engine: string;
}

/**
 * Whether a worker runs a command from an engine other than the one that started it:
 * the role is `worker`, the starting engine's root is named, and it resolves to a
 * different place than the root this process runs from. Null for any other session.
 */
export function otherEngine(env: Record<string, string | undefined>, pluginRoot: string, resolve: (path: string) => string): OtherEngine | null {
  const startedBy = env[PLUGIN_ROOT_VAR];
  if (env[WORKER_ROLE_VAR] !== 'worker' || !startedBy) return null;
  return resolve(startedBy) === resolve(pluginRoot) ? null : {startedBy, engine: pluginRoot};
}

/** The command a worker should run instead: the same one through the engine that started it. */
export function otherEngineRun(command: string, args: string[], startedBy: string): string {
  return `bun ${quote(join(startedBy, 'bin', 'work.ts'))} ${[command, ...args].join(' ')}`;
}

/** What a `verify` or `merge` run from another engine says. */
export function otherEngineMessage(command: string, found: OtherEngine, run: string): string {
  return `${command}: refused. This command ran from ${found.engine}, not from the engine that started this worker (${found.startedBy}), and a verdict or a merge from another engine does not count. Run it through that engine instead: ${run}. This is no reason to stop or to decline the ticket`;
}

/** The reason recorded on the `worker_denied` event for such a refusal. */
export function otherEngineReason(command: string, engine: string): string {
  return `other-engine: ${command} from ${engine}`;
}
