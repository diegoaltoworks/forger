import {existsSync, readFileSync} from 'fs';
import {join} from 'path';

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
