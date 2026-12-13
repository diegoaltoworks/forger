import {expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const PROJECTS = [join(import.meta.dir, '../..'), join(import.meta.dir, '../../../../../tools/brand')];

function scripts(dir: string): Record<string, string> {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8')).scripts;
}

test('the check script of each project runs the linter and fails on a warning', () => {
  for (const dir of PROJECTS) {
    const {check, lint} = scripts(dir);
    expect(check).toContain('lint');
    expect(lint).toContain('biome lint');
    expect(lint).toContain('--error-on-warnings');
  }
});

test('the engine check runs the dead-code check', () => {
  const {check, dead} = scripts(PROJECTS[0] as string);
  expect(check).toContain('dead');
  expect(dead).toBe('knip');
});
