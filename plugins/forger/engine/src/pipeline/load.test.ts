import {afterAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {FLAVOURS_DIR, listFlavours, loadOverlay, OVERLAY_FILE} from './load';

const root = mkdtempSync(join(tmpdir(), 'pipeline-load-'));
afterAll(() => rmSync(root, {recursive: true, force: true}));

describe('loadOverlay', () => {
  test('is undefined without a file, the parsed file with one, and an error naming a file that does not parse', () => {
    expect(loadOverlay(join(root, 'none'))).toBeUndefined();
    writeFileSync(join(root, OVERLAY_FILE), '{"disable":["risk"]}');
    expect(loadOverlay(root)).toEqual({disable: ['risk']});
    const bad = join(root, 'bad');
    mkdirSync(bad);
    writeFileSync(join(bad, OVERLAY_FILE), '{');
    expect(() => loadOverlay(bad)).toThrow(join(bad, OVERLAY_FILE));
  });
});

describe('listFlavours', () => {
  test('a flavour file that is not JSON is an error naming it', () => {
    const dir = join(root, FLAVOURS_DIR);
    mkdirSync(dir);
    writeFileSync(join(dir, 'broken.json'), 'nope');
    expect(() => listFlavours(dir)).toThrow(join(dir, 'broken.json'));
  });
});
