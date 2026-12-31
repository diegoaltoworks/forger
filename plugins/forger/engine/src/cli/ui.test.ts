import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';

import {execCapture} from '../adapters';
import type {CommandContext} from './command';
import {withBaseCheckout} from './screenshot';
import {ui} from './ui';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  process.exitCode = 0;
});

function project(captured: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-ui-approve-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  mkdirSync(join(root, 'docs/screenshots'), {recursive: true});
  writeFileSync(join(root, '.forger/ui.json'), JSON.stringify({paths: ['a'], start: 's', routes: ['/'], viewports: [{name: 'phone', width: 10, height: 10}], themes: ['light'], states: [{name: 'empty-cart', route: '/cart'}]}));
  if (captured) writeFileSync(join(root, 'docs/screenshots/empty-cart-phone-light.png'), 'image');
  return root;
}

function ctx(root: string, args: string[], owner?: string): CommandContext {
  return {values: {owner}, positionals: ['ui', ...args], projectRoot: root, run: () => () => 'Git User\n'} as unknown as CommandContext;
}

describe('ui approve', () => {
  test('copies the captures to the baseline directory and records who approved', async () => {
    const root = project(true);
    const log = spyOn(console, 'log').mockImplementation(() => {});
    await ui.run(ctx(root, ['approve', 'empty-cart'], 'The Owner'));
    log.mockRestore();
    expect(readFileSync(join(root, '.forger/ui-baselines/empty-cart-phone-light.png'), 'utf-8')).toBe('image');
    expect(JSON.parse(readFileSync(join(root, '.forger/ui-baselines/approved.json'), 'utf-8'))).toEqual({
      approved: [{name: 'empty-cart', approved_by: 'The Owner', files: ['docs/screenshots/empty-cart-phone-light.png']}],
    });
  });

  test('without --owner the git user is recorded', async () => {
    const root = project(true);
    const log = spyOn(console, 'log').mockImplementation(() => {});
    await ui.run(ctx(root, ['approve', 'empty-cart']));
    log.mockRestore();
    expect(readFileSync(join(root, '.forger/ui-baselines/approved.json'), 'utf-8')).toContain('"approved_by": "Git User"');
  });

  test('a state that was never captured, or is not declared, approves nothing', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {});
    const root = project(false);
    await ui.run(ctx(root, ['approve', 'empty-cart'], 'o'));
    expect(process.exitCode).toBe(1);
    await ui.run(ctx(root, ['approve', 'nope'], 'o'));
    expect(err.mock.calls.map(c => String(c[0])).join('\n')).toContain('no state or route named "nope"');
    err.mockRestore();
    expect(existsSync(join(root, '.forger/ui-baselines'))).toBe(false);
  });
});

describe('screenshot --before', () => {
  test('the before capture leaves no folder in the temp folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-before-test-'));
    dirs.push(root);
    const git = execCapture(root);
    for (const c of ['git init -q -b main', 'git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m first']) expect(git(c).exitCode).toBe(0);
    const trees: string[] = [];
    const seen = (cmd: string) => {
      const tree = /worktree add --detach "([^"]+)"/.exec(cmd)?.[1];
      if (tree) trees.push(tree);
      return git(cmd);
    };

    await withBaseCheckout(seen, 'main', async tree => expect(existsSync(tree)).toBe(true));
    await expect(withBaseCheckout(seen, 'main', () => Promise.reject(new Error('the capture failed')))).rejects.toThrow('the capture failed');
    await expect(withBaseCheckout(seen, 'no-such-ref', async () => {})).rejects.toThrow('cannot check out no-such-ref');

    expect(trees).toHaveLength(3);
    for (const tree of trees) expect(existsSync(dirname(tree))).toBe(false);
  });
});
