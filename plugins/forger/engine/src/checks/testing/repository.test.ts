import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join, resolve} from 'path';

import {parseTestingConfig} from './testing';

const REPO = resolve(import.meta.dir, '../../../../../..');
const read = (path: string) => readFileSync(join(REPO, path), 'utf-8');

/** The statements of a file, comments and the interpreter line left out. */
const statements = (path: string) =>
  read(path)
    .replace(/^#!.*\n|\/\*[\s\S]*?\*\/\n/g, '')
    .split('\n')
    .filter(l => l !== '' && !l.startsWith('import '));

describe('the coverage floor of this repository', () => {
  // `check coverage` in the gates holds the numbers; this holds what it is given to judge.
  test('this repository holds every counted file at the coverage floor', () => {
    const config = parseTestingConfig(read('.forger/testing.json'));
    expect(config.coverage_floor).toEqual({lines: 100, functions: 100});
    for (const report of config.coverage_report) {
      const scripts = (JSON.parse(read(join(report, '../../package.json'))) as {scripts: {check: string}}).scripts;
      expect(scripts.check).toContain('--coverage --coverage-reporter=lcov');
    }
    expect(config.coverage_report.map(r => join(r, '../..'))).toEqual(['plugins/forger/engine', 'tools/brand']);
    // No test loads an entry file, so no report counts it: each holds only its call.
    expect(statements('plugins/forger/bin/work.ts')).toEqual(['void entry();']);
    expect(statements('tools/brand/brand.ts')).toEqual(["console.log(writeBrand(BRAND_DIR).join('\\n'));"]);
  });
});
