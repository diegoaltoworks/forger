import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';

import {execCapture} from '../adapters';
import {fakeContext} from './fake-context.test';
import {withBaseCheckout} from './screenshot';
import {ui} from './ui';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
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

function ui_(root: string, args: string[], owner?: string, git: () => string = () => 'Git User\n') {
  return fakeContext({values: {owner}, positionals: ['ui', ...args], projectRoot: root, run: () => git});
}

const approved = (root: string): string => readFileSync(join(root, '.forger/ui-baselines/approved.json'), 'utf-8');

describe('ui approve', () => {
  test('copies the captures to the baseline directory and records who approved', async () => {
    const root = project(true);
    const fake = ui_(root, ['approve', 'empty-cart'], 'The Owner');
    await ui.run(fake.ctx);
    expect(fake.out).toEqual(['approved "empty-cart" (1 images) by The Owner']);
    expect(readFileSync(join(root, '.forger/ui-baselines/empty-cart-phone-light.png'), 'utf-8')).toBe('image');
    expect(JSON.parse(approved(root))).toEqual({
      approved: [{name: 'empty-cart', approved_by: 'The Owner', files: ['docs/screenshots/empty-cart-phone-light.png']}],
    });
  });

  test('without --owner the git user is recorded', async () => {
    const root = project(true);
    await ui.run(ui_(root, ['approve', 'empty-cart']).ctx);
    expect(approved(root)).toContain('"approved_by": "Git User"');
  });

  test('with no --owner and no git user, it records nothing', async () => {
    const root = project(true);
    const fake = ui_(root, ['approve', 'empty-cart'], undefined, () => {
      throw new Error('no user.name');
    });
    await ui.run(fake.ctx);
    expect(fake.codes).toEqual([1]);
    expect(existsSync(join(root, '.forger/ui-baselines'))).toBe(false);
  });

  test('a baseline folder that cannot be written is reported', async () => {
    const root = project(true);
    writeFileSync(join(root, '.forger/ui-baselines'), 'a file');
    const fake = ui_(root, ['approve', 'empty-cart'], 'o');
    await ui.run(fake.ctx);
    expect(fake.codes).toEqual([1]);
    expect(fake.err).toHaveLength(1);
  });

  test('a state that was never captured, or is not declared, approves nothing', async () => {
    const root = project(false);
    const first = ui_(root, ['approve', 'empty-cart'], 'o');
    await ui.run(first.ctx);
    expect(first.codes).toEqual([1]);
    const second = ui_(root, ['approve', 'nope'], 'o');
    await ui.run(second.ctx);
    expect(second.err.join('\n')).toContain('no state or route named "nope"');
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
