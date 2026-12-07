import {afterEach, describe, expect, test} from 'bun:test';
import {execSync} from 'child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join, resolve} from 'path';

import {runStructureCheck} from '../../checks';
import {formatSetup, runSetup} from '../setup';
import {formatUpgrade, runUpgrade} from '../upgrade';

const PLUGIN_ROOT = resolve(import.meta.dir, '../../../..');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function write(root: string, files: Record<string, string>): void {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), {recursive: true});
    writeFileSync(join(root, p), c);
  }
}

function repo(files: Record<string, string>): {root: string; run: (c: string) => string} {
  const root = mkdtempSync(join(tmpdir(), 'forger-structure-tree-'));
  dirs.push(root);
  write(root, files);
  const run = (c: string): string => execSync(c, {cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe']});
  run('git init -q -b main');
  run('git add -A && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init');
  return {root, run};
}

const config = (root: string): {frozen: string[]; server_guards: {files: string; must_import: string}[]} =>
  JSON.parse(readFileSync(join(root, '.forger/structure.json'), 'utf-8'));

/** Distinct first words, so only the folder size is at stake. */
const modules = (dir: string, count: number): Record<string, string> =>
  Object.fromEntries(Array.from({length: count}, (_, i) => [`${dir}m${i}.ts`, `export const v${i} = ${i};\n`]));

const OVER = 16;
const AT = 15;
const serverFile = "import 'server-only';\nexport const a = 1;\n";
const guardFor = (files: string): {files: string; must_import: string} => ({files, must_import: 'server-only'});

describe('frozen folders at setup', () => {
  test('a folder over the folder limit at setup is written into frozen', () => {
    const {root, run} = repo({...modules('src/lib/', OVER), ...modules('', OVER)});
    const result = runSetup(root, PLUGIN_ROOT, {run});
    expect(config(root).frozen).toEqual(['.', 'src/lib']);
    expect(result.structure?.frozen).toEqual(['.', 'src/lib']);
    expect(formatSetup(result)).toContain('structure  frozen: src/lib is over the folder limit and can only shrink; a new file belongs in a subfolder');
    expect(formatSetup(result)).not.toContain('frozen is off');
  });

  test('a new file in a folder setup froze fails check structure, one in a subfolder passes', () => {
    const {root, run} = repo({...modules('src/', OVER), ...modules('', OVER)});
    runSetup(root, PLUGIN_ROOT, {run});
    write(root, {'src/sub/fresh.ts': 'export {};\n'});
    expect(runStructureCheck(root, run).findings).toEqual([]);
    write(root, {'src/fresh.ts': 'export {};\n', 'fresh.ts': 'export {};\n'});
    const frozen = runStructureCheck(root, run).findings.filter(f => f.rule === 'structure.frozen-folder');
    expect(frozen.map(f => f.file).sort()).toEqual(['fresh.ts', 'src/fresh.ts']);
  });

  test('a folder at or under the limit is not frozen', () => {
    const {root, run} = repo({...modules('src/at/', AT), ...modules('src/under/', 2)});
    const result = runSetup(root, PLUGIN_ROOT, {run});
    expect(config(root).frozen).toEqual([]);
    expect(result.structure?.frozen).toEqual([]);
  });

  test('an ignored path is never frozen or guarded', () => {
    const {root, run} = repo({...modules('vendor/', OVER), 'dist/db.ts': serverFile});
    runSetup(root, PLUGIN_ROOT, {run});
    expect(config(root).frozen).toEqual([]);
    expect(config(root).server_guards).toEqual([]);
  });

  test('check structure exits 0 right after setup on a repository with a folder over the limit', () => {
    const {root, run} = repo({
      ...modules('src/', OVER),
      'src/server/db.ts': serverFile,
      'app/page.ts': "'use client';\nimport {a} from '../src/server/db';\nexport const b = a;\n",
    });
    runSetup(root, PLUGIN_ROOT, {run});
    expect(runStructureCheck(root, run).findings).toEqual([]);
  });

  test('setup --upgrade that adds the structure pack freezes too', () => {
    const {root, run} = repo(modules('src/', OVER));
    runSetup(root, PLUGIN_ROOT, {packs: ['base'], run});
    const result = runUpgrade(root, PLUGIN_ROOT, run);
    expect(config(root).frozen).toEqual(['src']);
    expect(formatUpgrade(result)).toContain('structure  frozen: src ');
    expect(runStructureCheck(root, run).findings).toEqual([]);
  });

  test('a baseline that is already there gets nothing frozen or guarded, since it would not cover them', () => {
    const {root, run} = repo({...modules('src/', OVER), 'lib/db.ts': serverFile, '.forger/structure-baseline.json': '{"entries": []}\n'});
    runSetup(root, PLUGIN_ROOT, {run});
    expect(config(root).frozen).toEqual([]);
    expect(config(root).server_guards).toEqual([]);
  });
});

describe('server guards from what a folder does', () => {
  test('a folder whose every source file imports server-only gets a server guard', () => {
    const {root, run} = repo({
      'package.json': JSON.stringify({dependencies: {next: '1.0.0'}}),
      'lib/db/client.ts': serverFile,
      'lib/db/query.ts': 'import "server-only";\nexport const q = 1;\n',
      'lib/db/query.test.ts': 'export {};\n',
    });
    const result = runSetup(root, PLUGIN_ROOT, {run});
    expect(config(root).server_guards).toEqual([guardFor('**/*.server.*'), guardFor('lib/db/*')]);
    expect(result.structure?.server_guards).toEqual([guardFor('**/*.server.*'), guardFor('lib/db/*')]);
    expect(formatSetup(result)).toContain('structure  server-only guard added for lib/db/* (every source file there imports it)');
    expect(runStructureCheck(root, run).findings).toEqual([]);
    write(root, {'lib/db/fresh.ts': 'export {};\n'});
    expect(runStructureCheck(root, run).findings.map(f => [f.rule, f.file])).toEqual([['structure.server-guard', 'lib/db/fresh.ts']]);
  });

  test('a folder where one source file does not import server-only gets no guard', () => {
    const {root, run} = repo({'lib/db/client.ts': serverFile, 'lib/db/types.ts': 'export type A = 1;\n'});
    const result = runSetup(root, PLUGIN_ROOT, {run});
    expect(config(root).server_guards).toEqual([]);
    expect(result.structure?.server_guards).toEqual([]);
  });
});

describe('a directory git cannot list', () => {
  test('setup still writes the defaults that do not come from the tree', () => {
    const {root, run} = repo({'package.json': JSON.stringify({dependencies: {next: '1.0.0'}})});
    rmSync(join(root, '.git'), {recursive: true, force: true});
    const result = runSetup(root, PLUGIN_ROOT, {run});
    expect(config(root).server_guards).toEqual([guardFor('**/*.server.*')]);
    expect(result.structure?.baselineError).toBeDefined();
  });
});

describe('an existing structure config', () => {
  test('setup leaves the frozen list and the guards of an existing structure config alone', () => {
    const kept = '{"frozen": [], "server_guards": []}\n';
    const {root, run} = repo({...modules('src/', OVER), 'lib/db.ts': serverFile, '.forger/structure.json': kept});
    const result = runSetup(root, PLUGIN_ROOT, {run});
    expect(readFileSync(join(root, '.forger/structure.json'), 'utf-8')).toBe(kept);
    expect(result.structure?.frozen).toEqual([]);
    expect(result.structure?.server_guards).toEqual([]);
  });
});
