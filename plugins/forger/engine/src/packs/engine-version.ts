import {existsSync, readFileSync} from 'fs';
import {join} from 'path';

export interface EngineAt {
  folder: string;
  version: string | null;
}

/** The forger plugin Claude Code has recorded as installed, null when there is none; the first record wins. */
export function installedForger(home: string): EngineAt | null {
  const record = join(home, '.claude', 'plugins', 'installed_plugins.json');
  if (!existsSync(record)) return null;
  try {
    const plugins = (JSON.parse(readFileSync(record, 'utf-8')) as {plugins?: Record<string, Array<{installPath?: unknown}>>}).plugins ?? {};
    for (const [key, installs] of Object.entries(plugins)) {
      if (key.split('@')[0] !== 'forger') continue;
      for (const i of installs) if (typeof i.installPath === 'string') return {folder: i.installPath, version: readEngineVersion(i.installPath)};
    }
  } catch {
    return null;
  }
  return null;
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
