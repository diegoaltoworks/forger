import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {fakeContext} from './fake-context.test';
import {intent, manifestDependencies} from './intent';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function repo(manifest?: string): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-intent-'));
  dirs.push(root);
  if (manifest !== undefined) writeFileSync(join(root, 'package.json'), manifest);
  return root;
}

describe('manifestDependencies', () => {
  test('lists runtime and dev dependencies', () => {
    const root = repo(JSON.stringify({dependencies: {phaser: '1'}, devDependencies: {typescript: '5'}}));
    expect(manifestDependencies(root)).toEqual(['phaser', 'typescript']);
  });
  test('is empty without a manifest or with a broken one', () => {
    expect(manifestDependencies(repo())).toEqual([]);
    expect(manifestDependencies(repo('{nope'))).toEqual([]);
  });
});

describe('the intent command', () => {
  const phaser = () => repo(JSON.stringify({dependencies: {phaser: '1'}}));

  test('prints JSON with the signals', async () => {
    const fake = fakeContext({values: {request: 'A playful demo', json: true}, projectRoot: phaser()});
    await intent.run(fake.ctx);
    const out = JSON.parse(fake.out[0]!);
    expect(out.intent).toBe('creative');
    expect(out.signals.map((s: {id: string}) => s.id)).toEqual(['demo', 'playful', 'dependency']);
  });
  test('prints the intent, then one line for each signal', async () => {
    const fake = fakeContext({values: {request: 'A playful demo'}, projectRoot: phaser()});
    await intent.run(fake.ctx);
    expect(fake.out[0]).toBe('creative');
    expect(fake.out[1]).toMatch(/^ {2}\S+: demo \(.+\)$/);
    expect(fake.out).toHaveLength(4);
  });
  test('refuses an empty request', async () => {
    const fake = fakeContext({projectRoot: repo()});
    await intent.run(fake.ctx);
    expect(fake.err).toEqual(['Usage: intent --request <text> [--json]']);
    expect(fake.codes).toEqual([1]);
  });
});
