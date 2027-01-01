import {afterAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join} from 'path';

import {installedForger, readEngineVersion} from './engine-version';

const root = mkdtempSync(join(tmpdir(), 'forger-engine-version-'));
afterAll(() => rmSync(root, {recursive: true, force: true}));

function write(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), {recursive: true});
  writeFileSync(join(root, path), text);
}

describe('records that are not JSON', () => {
  test('give no install and no version', () => {
    write('.claude/plugins/installed_plugins.json', 'not json');
    write('plugin/.claude-plugin/plugin.json', 'not json');
    expect(installedForger(root)).toBeNull();
    expect(readEngineVersion(join(root, 'plugin'))).toBeNull();
  });
});

describe('a record with no forger in it', () => {
  test('gives no install', () => {
    write('other/.claude/plugins/installed_plugins.json', '{"plugins": {"another@market": []}}');
    expect(installedForger(join(root, 'other'))).toBeNull();
  });
});
