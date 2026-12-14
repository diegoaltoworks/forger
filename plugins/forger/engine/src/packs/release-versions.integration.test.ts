import {expect, test} from 'bun:test';
import {spawnSync} from 'child_process';
import {readFileSync} from 'fs';
import {join, resolve} from 'path';

import {changedWithoutVersion, type PackFiles, type PackSnapshot} from './release-versions';

const repo = resolve(import.meta.dir, '../../../../..');
const PACKS = 'plugins/forger/packs';

function git(...args: string[]): string {
  const r = spawnSync('git', args, {cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
  return r.status === 0 ? r.stdout : '';
}

function snapshotAt(ref: string | null): PackSnapshot[] {
  const paths = (ref ? git('ls-tree', '-r', '--name-only', '-z', ref, '--', PACKS) : git('ls-files', '-z', '--', PACKS)).split('\0').filter(Boolean);
  const byPack = new Map<string, PackFiles>();
  for (const path of paths) {
    const [id, ...rest] = path.slice(PACKS.length + 1).split('/');
    if (!id || rest.length === 0) continue;
    const text = ref ? git('show', `${ref}:${path}`) : readFileSync(join(repo, path), 'utf8');
    byPack.set(id, (byPack.get(id) ?? new Map()).set(rest.join('/'), text));
  }
  return [...byPack].flatMap(([id, files]) => {
    const manifest = files.get('pack.json');
    return manifest ? [{id, version: (JSON.parse(manifest) as {version: string}).version, files}] : [];
  });
}

test('a pack whose files changed since the last release must change its version', () => {
  const tags = git('tag', '--list', 'v*', '--sort=-v:refname').split('\n').filter(Boolean);
  if (tags.length === 0) return;
  const last = tags[0] as string;
  const changed = changedWithoutVersion(snapshotAt(null), snapshotAt(last));
  expect(changed, `these packs changed since ${last} but kept their version: raise "version" in each pack.json`).toEqual([]);
});
