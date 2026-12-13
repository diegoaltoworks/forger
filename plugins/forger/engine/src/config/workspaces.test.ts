import {afterAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {readWorkspaces} from './workspaces';

const root = mkdtempSync(join(tmpdir(), 'workspaces-'));
afterAll(() => rmSync(root, {recursive: true, force: true}));

let n = 0;
function repo(files: Record<string, string>, dirs: string[]): string {
  const dir = join(root, String(n++));
  mkdirSync(dir, {recursive: true});
  for (const d of dirs) mkdirSync(join(dir, d), {recursive: true});
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

describe('readWorkspaces', () => {
  test('expands a plain directory and a one-level glob, skips what is missing, and reports other globs as unread', () => {
    const dir = repo(
      {'package.json': JSON.stringify({workspaces: ['tools', 'gone', 'packages/*', 'apps/**', '../out', '!packages/c', '']})},
      ['tools', 'packages/a', 'packages/b', 'packages/.hidden', 'packages/node_modules']
    );
    expect(readWorkspaces(dir)).toEqual({dirs: ['packages/a', 'packages/b', 'tools'], unread: ['apps/**', '../out']});
  });

  test('reads pnpm-workspace.yaml and the object form of package.json workspaces', () => {
    const dir = repo(
      {
        'package.json': JSON.stringify({workspaces: {packages: ['libs/*']}}),
        'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - \"tools\" # comment\nother:\n  - nope\n",
      },
      ['libs/x', 'apps/y', 'tools']
    );
    expect(readWorkspaces(dir).dirs).toEqual(['apps/y', 'libs/x', 'tools']);
  });

  test('a repository with no manifest has no workspaces', () => {
    expect(readWorkspaces(repo({}, []))).toEqual({dirs: [], unread: []});
  });
});
