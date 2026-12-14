import {createHash} from 'crypto';

/** One pack's files by path relative to the pack folder, as text. */
export type PackFiles = Map<string, string>;

/** A hash of a pack's content with its `version` field left out, so a version bump alone is not a change. */
export function packDigest(files: PackFiles): string {
  const hash = createHash('sha256');
  for (const path of [...files.keys()].sort()) {
    let text = files.get(path) as string;
    if (path === 'pack.json') {
      const {version: _version, ...rest} = JSON.parse(text) as Record<string, unknown>;
      text = JSON.stringify(rest);
    }
    hash.update(`${path}\0${text}\0`);
  }
  return hash.digest('hex');
}

export interface PackSnapshot {
  id: string;
  version: string;
  files: PackFiles;
}

/** The packs whose content differs from the release's while the version is the same. */
export function changedWithoutVersion(current: PackSnapshot[], released: PackSnapshot[]): string[] {
  return current
    .filter(now => {
      const before = released.find(p => p.id === now.id);
      return before !== undefined && before.version === now.version && packDigest(before.files) !== packDigest(now.files);
    })
    .map(p => p.id)
    .sort();
}
