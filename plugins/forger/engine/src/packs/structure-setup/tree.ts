/**
 * What the tree itself says at setup: the folders already over the folder
 * limit, which are frozen, and the folders whose every source file imports
 * `server-only`, which keep doing so. Pure over the source paths and a reader
 * of each file's imports.
 */

import type {ServerGuard} from '../../checks';

export const SERVER_ONLY = 'server-only';

export interface TreeRules {
  /** Folder paths, `.` for the root. */
  frozen: string[];
  server_guards: ServerGuard[];
}

export function treeRules(sources: string[], folderLimit: number, importsOf: (path: string) => string[]): TreeRules {
  const folders = new Map<string, string[]>();
  for (const p of sources) {
    const dir = p.slice(0, Math.max(p.lastIndexOf('/'), 0));
    folders.set(dir, [...(folders.get(dir) ?? []), p]);
  }
  const sorted = [...folders].sort(([a], [b]) => a.localeCompare(b));
  return {
    frozen: sorted.filter(([, files]) => files.length > folderLimit).map(([dir]) => dir || '.'),
    server_guards: sorted
      .filter(([, files]) => files.every(p => importsOf(p).includes(SERVER_ONLY)))
      .map(([dir]) => ({files: dir === '' ? '*' : `${dir}/*`, must_import: SERVER_ONLY})),
  };
}
