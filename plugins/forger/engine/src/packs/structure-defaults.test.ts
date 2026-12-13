import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {applyStructureDefaults, finishStructure} from './structure-defaults';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});
function project(structure: string | null): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-structdef-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'), {recursive: true});
  if (structure !== null) writeFileSync(join(root, '.forger/structure.json'), structure);
  return root;
}

describe('a structure config that is not JSON', () => {
  test('defaults add nothing and the file is left as it is', () => {
    const root = project('{ not json');
    expect(applyStructureDefaults(root)).toEqual({server_guards: [], boundaries: [], frozen: []});
    expect(readFileSync(join(root, '.forger/structure.json'), 'utf-8')).toBe('{ not json');
  });

  test('finishing the install reports nothing added and no rule as off', () => {
    const root = project('{ not json');
    expect(finishStructure(root, true)).toMatchObject({server_guards: [], boundaries: [], frozen: [], off: [], baseline: null});
  });
});

describe('a missing structure config', () => {
  test('defaults add nothing', () => {
    expect(applyStructureDefaults(project(null))).toEqual({server_guards: [], boundaries: [], frozen: []});
  });
});
