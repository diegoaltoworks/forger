import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {fakeContext} from '../fake-context.test';
import {release} from '.';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-release-'));
  dirs.push(root);
  writeFileSync(join(root, 'a.json'), '{"version": "0.1.0"}\n');
  return root;
}

const LOG = 'h1\tfix: one (#11)\n';

function context(root: string, values: Record<string, unknown>) {
  const run = (cmd: string): string => {
    if (cmd.startsWith('git tag -l')) return 'v0.1.0\n';
    if (cmd.startsWith('git log --first-parent')) return LOG;
    return '[]';
  };
  return fakeContext({
    values,
    projectRoot: root,
    config: {release: {files: [{path: 'a.json', key: 'version'}], changelog: 'CHANGELOG.md'}, base_branch: 'main', tracker: {label: 'ready'}},
    run: () => run,
    tracker: () => ({tickets: () => []}),
  });
}

describe('release', () => {
  test('--write writes the version into the files of the project, which --check then accepts', () => {
    const root = project();
    const write = context(root, {write: true, version: '0.1.1'});
    release.run(write.ctx);
    expect(write.out).toEqual(['wrote 0.1.1 into a.json, CHANGELOG.md']);
    expect(readFileSync(join(root, 'a.json'), 'utf-8')).toBe('{"version": "0.1.1"}\n');
    const changelog = join(root, 'CHANGELOG.md');
    const summary = ['What is new', 'To update', 'What behaves differently'].map(h => `### ${h}\n\n- nothing\n\n`).join('');
    writeFileSync(changelog, readFileSync(changelog, 'utf-8').replace('## 0.1.1\n\n', `## 0.1.1\n\n${summary}`));
    const check = context(root, {check: true, version: '0.1.1'});
    release.run(check.ctx);
    expect(check.out).toEqual(['every file holds 0.1.1']);
    expect([...write.codes, ...check.codes]).toEqual([]);
  });

  test('--check prints what differs and exits 1', () => {
    const c = context(project(), {check: true, version: '0.2.0'});
    release.run(c.ctx);
    expect(c.err.join('\n')).toContain('a.json holds 0.1.0, not 0.2.0');
    expect(c.out).toEqual([]);
    expect(c.codes).toEqual([1]);
  });

  test('two modes are refused', () => {
    const c = context(project(), {plan: true, notes: true});
    release.run(c.ctx);
    expect(c.err).toEqual(['release: pass only one of --plan, --file, --write, --check, --notes']);
    expect(c.codes).toEqual([1]);
  });

  test('no mode is refused', () => {
    const c = context(project(), {});
    release.run(c.ctx);
    expect(c.err.join('\n')).toContain('release: pass one of');
    expect(c.codes).toEqual([1]);
  });
});
