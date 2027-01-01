import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {parseStructureConfig} from './config';
import {countLines, growthFrom} from './length';
import {runStructureCheck} from './structure-check';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const body = (n: number) => 'export const x = 1;\n'.repeat(n);
const CONFIG = {file_length_indicator: {source: 5, tests: 8}};

function repo(files: Record<string, number>, config: Record<string, unknown> = CONFIG): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-length-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'), {recursive: true});
  writeFileSync(join(root, '.forger/structure.json'), JSON.stringify(config));
  for (const [name, lines] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), {recursive: true});
    writeFileSync(join(root, name), body(lines));
  }
  return root;
}

const runner = (paths: string[], opts: {numstat?: string; untracked?: string[]; noBase?: boolean} = {}): CommandRunner => cmd => {
  if (cmd === 'git ls-files') return paths.filter(p => !(opts.untracked ?? []).includes(p)).join('\n');
  if (cmd.startsWith('git ls-files')) return (opts.untracked ?? []).join('\n');
  if (cmd.startsWith('git merge-base')) return opts.noBase ? '' : 'abc';
  if (cmd.startsWith('git diff --numstat')) return opts.numstat ?? '';
  return '';
};

const warned = (root: string, run: CommandRunner, inRun = false) => runStructureCheck(root, run, undefined, {inRun}).warnings;

describe('file length', () => {
  test('a source file over the indicator is a warning with its line count and does not fail the check', () => {
    const paths = ['src/a.ts', 'src/b.ts'];
    const out = runStructureCheck(repo({'src/a.ts': 6, 'src/b.ts': 5}), runner(paths));
    expect(out.findings).toEqual([]);
    expect(out.warnings.map(w => [w.file, w.opinion, w.lines, w.marked])).toEqual([['src/a.ts', 'structure.file-length', 6, false]]);
    expect(out.warnings[0]?.detail).toContain('6 lines');
  });

  test('a test file is measured against the tests indicator', () => {
    const paths = ['src/a.test.ts', 'src/b.test.ts'];
    const out = warned(repo({'src/a.test.ts': 9, 'src/b.test.ts': 8}), runner(paths));
    expect(out.map(w => [w.file, w.lines])).toEqual([['src/a.test.ts', 9]]);
    expect(out[0]?.detail).toContain('indicator of 8');
  });

  test('a file covered by an exemption with a reason gives no warning', () => {
    const config = {...CONFIG, file_length_exempt: [{glob: 'src/tables/**', reason: 'a data table reads best whole'}]};
    expect(warned(repo({'src/tables/a.ts': 20}, config), runner(['src/tables/a.ts']))).toEqual([]);
  });

  test('an exemption with no reason is refused', () => {
    for (const entry of [{glob: 'a/**'}, {glob: 'a/**', reason: '  '}]) {
      expect(() => parseStructureConfig(JSON.stringify({file_length_exempt: [entry]}))).toThrow('file_length_exempt[0].reason');
    }
  });

  test('inside a run the check marks a file the branch took past the indicator, and one it made longer while past it', () => {
    const paths = ['src/past.ts', 'src/longer.ts', 'src/new.ts', 'src/added.ts'];
    const root = repo({'src/past.ts': 7, 'src/longer.ts': 9, 'src/new.ts': 6, 'src/added.ts': 6});
    const run = runner(paths, {numstat: '3\t0\tsrc/past.ts\n2\t1\tsrc/longer.ts\n6\t0\tsrc/added.ts', untracked: ['src/new.ts']});
    const out = warned(root, run, true);
    expect(out.map(w => [w.file, w.marked]).sort()).toEqual([['src/added.ts', true], ['src/longer.ts', true], ['src/new.ts', true], ['src/past.ts', true]]);
    expect(out.find(w => w.file === 'src/longer.ts')?.detail).toContain('from 8');
  });

  test('a file already past the indicator that did not grow is not marked', () => {
    const paths = ['src/same.ts', 'src/shorter.ts', 'lib/moved.ts', 'src/grown.ts'];
    const root = repo({'src/same.ts': 7, 'src/shorter.ts': 7, 'lib/moved.ts': 7, 'src/grown.ts': 7});
    const run = runner(paths, {numstat: '1\t3\tsrc/shorter.ts\n1\t1\t{src => lib}/moved.ts\n1\t0\tsrc/grown.ts'});
    expect(warned(root, run, true).map(w => [w.file, w.marked])).toEqual([['src/grown.ts', true], ['lib/moved.ts', false], ['src/same.ts', false], ['src/shorter.ts', false]]);
    expect(warned(root, run).every(w => !w.marked)).toBe(true);
  });

  test('a local base ref behind the remote does not make other merges count as the branch growth', () => {
    const asked: string[] = [];
    const run: CommandRunner = cmd => {
      asked.push(cmd);
      if (cmd === 'git ls-files') return 'src/a.ts';
      if (cmd === "git merge-base 'main' HEAD") return 'old';
      if (cmd === "git merge-base 'origin/main' HEAD") return 'new';
      if (cmd === 'git merge-base --independent old new') return 'new';
      return '';
    };
    expect(warned(repo({'src/a.ts': 7}), run, true).map(w => w.marked)).toEqual([false]);
    expect(asked).toContain('git diff --numstat -M new');
  });

  test('a base that cannot be found leaves the files unmarked and still does not fail', () => {
    const out = runStructureCheck(repo({'src/a.ts': 7}), runner(['src/a.ts'], {noBase: true}), undefined, {inRun: true});
    expect(out.findings).toEqual([]);
    expect(out.warnings.map(w => w.marked)).toEqual([false]);
    expect(out.warnings[0]?.detail).toContain('growth is not known');
  });

  test('the file length keys are validated and have defaults', () => {
    const defaults = parseStructureConfig('{}');
    expect(defaults.file_length_indicator).toEqual({source: 300, tests: 600});
    expect(defaults.file_length_exempt).toEqual([]);
    expect(parseStructureConfig('{"file_length_indicator": {"tests": 900}}').file_length_indicator).toEqual({source: 300, tests: 900});
    const refused: [unknown, string][] = [
      [{file_length_indicator: 300}, 'file_length_indicator'],
      [{file_length_indicator: {source: 0}}, 'file_length_indicator.source'],
      [{file_length_indicator: {tests: 1.5}}, 'file_length_indicator.tests'],
      [{file_length_indicator: {docs: 1}}, 'file_length_indicator.docs'],
      [{file_length_exempt: {}}, 'file_length_exempt'],
      [{file_length_exempt: [{reason: 'r'}]}, 'file_length_exempt[0].glob'],
      [{file_length_exempt: [{glob: 'a', reason: 'r', until: 'x'}]}, 'file_length_exempt[0].until'],
    ];
    for (const [config, key] of refused) expect(() => parseStructureConfig(JSON.stringify(config))).toThrow(key);
  });

  test('lines are counted with and without a final newline', () => {
    expect([countLines(''), countLines('a'), countLines('a\n'), countLines('a\nb')]).toEqual([0, 1, 1, 2]);
  });

  test('numstat renames are read under the new path and binary files are skipped', () => {
    expect([...growthFrom('2\t0\ta/{ => b}/c.ts\n1\t4\told.ts => new.ts\n-\t-\timg.png')]).toEqual([['a/b/c.ts', 2], ['new.ts', -3]]);
  });
});
