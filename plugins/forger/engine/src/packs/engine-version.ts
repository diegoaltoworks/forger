import {copyFileSync, existsSync, readFileSync, renameSync, writeFileSync} from 'fs';
import {join} from 'path';

export interface EngineAt {
  folder: string;
  version: string | null;
}

interface PluginEntry {
  scope?: unknown;
  projectPath?: unknown;
  installPath?: unknown;
}

const recordPath = (home: string): string => join(home, '.claude', 'plugins', 'installed_plugins.json');

const isFolderEntry = (e: PluginEntry): boolean => typeof e.projectPath === 'string';

function readRecord(home: string): {version?: unknown; plugins: Record<string, PluginEntry[]>} | null {
  const file = recordPath(home);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as {plugins?: Record<string, PluginEntry[]>};
    return {...parsed, plugins: parsed.plugins ?? {}};
  } catch {
    return null;
  }
}

const isForger = (key: string): boolean => key.split('@')[0] === 'forger';

/** The forger plugin Claude Code has recorded as installed for the user, null when there is none; a per-folder entry is never read. */
export function installedForger(home: string): EngineAt | null {
  const record = readRecord(home);
  if (!record) return null;
  for (const [key, installs] of Object.entries(record.plugins)) {
    if (!isForger(key)) continue;
    for (const i of installs) if (!isFolderEntry(i) && typeof i.installPath === 'string') return {folder: i.installPath, version: readEngineVersion(i.installPath)};
  }
  return null;
}

/** How many per-folder forger entries the record holds for `folder`. */
export function forgerEntriesFor(home: string, folder: string): number {
  const record = readRecord(home);
  if (!record) return 0;
  return Object.entries(record.plugins).reduce((n, [key, installs]) => n + (isForger(key) ? installs.filter(i => i.projectPath === folder).length : 0), 0);
}

/**
 * Removes the per-folder forger entries `drop` names, never another plugin's entry nor a user-scope one, and
 * returns how many it removed. The record is copied to a backup beside it first and replaced whole, so it is
 * never left half written; one that cannot be read is left alone.
 */
export function dropForgerEntries(home: string, drop: (folder: string) => boolean): number {
  const record = readRecord(home);
  if (!record) return 0;
  let removed = 0;
  const plugins: Record<string, PluginEntry[]> = {};
  for (const [key, installs] of Object.entries(record.plugins)) {
    plugins[key] = isForger(key)
      ? installs.filter(i => {
          const gone = typeof i.projectPath === 'string' && drop(i.projectPath);
          if (gone) removed++;
          return !gone;
        })
      : installs;
  }
  if (removed === 0) return 0;
  const file = recordPath(home);
  copyFileSync(file, `${file}.forger-backup`);
  const next = `${file}.forger-tmp`;
  writeFileSync(next, `${JSON.stringify({...record, plugins}, null, 2)}\n`);
  renameSync(next, file);
  return removed;
}

/** Removes the per-folder forger entries whose folder no longer exists; returns how many. */
export function dropGoneForgerEntries(home: string): number {
  return dropForgerEntries(home, folder => !existsSync(folder));
}

/** The version in the plugin manifest of the folder the engine runs from, null when it cannot be read. */
export function readEngineVersion(pluginRoot: string): string | null {
  const file = join(pluginRoot, '.claude-plugin', 'plugin.json');
  if (!existsSync(file)) return null;
  try {
    const v = (JSON.parse(readFileSync(file, 'utf-8')) as {version?: unknown}).version;
    return typeof v === 'string' && v !== '' ? v : null;
  } catch {
    return null;
  }
}

function parts(version: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True when `version` is a lower release than `than`; a version that is not major.minor.patch is never older. */
export function isOlderVersion(version: string, than: string): boolean {
  const a = parts(version);
  const b = parts(than);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] as number) < (b[i] as number);
  return false;
}
