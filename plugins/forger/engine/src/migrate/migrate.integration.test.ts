import {afterEach, describe, expect, test} from 'bun:test';
import {execSync} from 'child_process';
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {execRunner} from '../adapters';
import {main} from '../cli';
import {runDecisionsCheck} from '../checks';
import {sha256} from '../packs';
import {rewriteMovedPaths, staleReferences} from './docs';
import {MigrateRefused, foreignWorkerCommand, formatMigrate, planMoves, runMigrate, trackedNames} from './migrate';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function legacyRepo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-migrate-')));
  dirs.push(root);
  execSync('git init -q', {cwd: root});
  mkdirSync(join(root, '.claude/opinions'), {recursive: true});
  writeFileSync(join(root, '.claude/workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, paths: {backlog: '.claude/backlog.json'}}));
  writeFileSync(join(root, '.claude/backlog.json'), '{"features":{}}');
  writeFileSync(join(root, '.claude/opinions/docs.md'), 'x');
  writeFileSync(join(root, '.claude/forger.lock.json'), '{"packs":[{"id":"docs","version":"1","files":[{"path":".claude/opinions/docs.md","sha256":"a"}]}]}');
  writeFileSync(join(root, '.claude/settings.local.json'), '{}');
  writeFileSync(join(root, '.claude/state.json'), '{}');
  execSync('git add .claude/workloop.config.json .claude/backlog.json .claude/opinions .claude/forger.lock.json', {cwd: root});
  return root;
}

describe('planMoves', () => {
  test('moves what forger owns, leaves the harness files, skips what .forger already holds', () => {
    const plan = planMoves(['backlog.json', 'settings.local.json', 'opinions', 'ui.json.upstream', 'process.md'], ['process.md'], new Set(['backlog.json']));
    expect(plan.moves).toEqual([
      {name: 'backlog.json', tracked: true},
      {name: 'opinions', tracked: false},
      {name: 'ui.json.upstream', tracked: false},
    ]);
    expect(plan.skipped).toEqual(['process.md']);
  });
  test('trackedNames reads the top-level names under the legacy folder', () => {
    expect([...trackedNames('.claude/a.json\n.claude/opinions/x.md\nother/y')]).toEqual(['a.json', 'opinions']);
  });
});

describe('migrate then check decisions', () => {
  test('a branch that only runs migrate needs no ADR for the moved layer map', () => {
    const root = legacyRepo();
    const git = (cmd: string) => execSync(`git -c user.name=t -c user.email=t@t ${cmd}`, {cwd: root, stdio: 'pipe'});
    git('checkout -q -b main');
    writeFileSync(join(root, '.claude/architecture.json'), '{"layers":[{"name":"core"}]}');
    git('add .claude/architecture.json');
    git('commit -q -m base');
    git('checkout -q -b feat/migrate');
    expect(runMigrate(root, execRunner(root)).status).toBe('migrated');
    expect(existsSync(join(root, '.forger/architecture.json'))).toBe(true);
    expect(runDecisionsCheck(root, execRunner(root))).toEqual([]);
  });
});

describe('migrate', () => {
  test('moves the files, keeps the harness files, repoints the config and lock, and a second run does nothing', () => {
    const root = legacyRepo();
    const first = runMigrate(root, execRunner(root));
    expect(first.status).toBe('migrated');
    expect(first.moved).toContain('backlog.json');
    expect(existsSync(join(root, '.forger/backlog.json'))).toBe(true);
    expect(existsSync(join(root, '.claude/backlog.json'))).toBe(false);
    expect(existsSync(join(root, '.claude/settings.local.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(root, '.forger/workloop.config.json'), 'utf-8')).paths.backlog).toBe('.forger/backlog.json');
    expect(readFileSync(join(root, '.forger/forger.lock.json'), 'utf-8')).toContain('".forger/opinions/docs.md"');
    expect(readFileSync(join(root, '.gitignore'), 'utf-8')).toContain('.forger/runner.lock');
    const tracked = execSync('git ls-files', {cwd: root, encoding: 'utf-8'});
    expect(tracked).toContain('.forger/backlog.json');
    expect(tracked).not.toContain('.claude/backlog.json');
    expect(runMigrate(root, execRunner(root)).status).toBe('nothing');
  });

  test('refuses while a runner holds the lock, and moves nothing', () => {
    const root = legacyRepo();
    writeFileSync(join(root, '.claude/runner.lock'), String(process.pid));
    expect(() => runMigrate(root, execRunner(root))).toThrow(MigrateRefused);
    expect(existsSync(join(root, '.claude/backlog.json'))).toBe(true);
    expect(existsSync(join(root, '.forger'))).toBe(false);
  });

  test('a dead runner lock does not block, and the lock file moves with the rest', () => {
    const root = legacyRepo();
    writeFileSync(join(root, '.claude/runner.lock'), '999999999');
    expect(runMigrate(root, execRunner(root)).status).toBe('migrated');
  });

  test('the CLI warns once on a legacy repo, then migrate exits non-zero while the lock is live', async () => {
    const root = legacyRepo();
    process.chdir(root);
    const errors: string[] = [];
    const orig = console.error;
    const logs: string[] = [];
    const origLog = console.log;
    console.error = (...a: unknown[]) => void errors.push(a.join(' '));
    console.log = (...a: unknown[]) => void logs.push(a.join(' '));
    try {
      await main(['status', '--json']);
      expect(errors.filter(e => e.includes('migrate'))).toHaveLength(1);
      writeFileSync(join(root, '.claude/runner.lock'), String(process.pid));
      process.exitCode = 0;
      await main(['migrate']);
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;
      rmSync(join(root, '.claude/runner.lock'));
      await main(['migrate']);
      expect(process.exitCode ?? 0).toBe(0);
      expect(existsSync(join(root, '.forger/workloop.config.json'))).toBe(true);
    } finally {
      console.error = orig;
      console.log = origLog;
      process.exitCode = 0;
    }
  });
});

describe('the references to moved files', () => {
  const moved = new Set(['process.md', 'opinions']);

  test('rewrites this project\'s moved paths only, and keeps the full stop after one', () => {
    const rewrite = (text: string) => rewriteMovedPaths(text, moved);
    expect(rewrite('Read .claude/process.md. Then `.claude/opinions/docs.md`')).toBe('Read .forger/process.md. Then `.forger/opinions/docs.md`');
    for (const kept of ['$HOME/.claude/process.md', 'packages/a/.claude/process.md', '../.claude/process.md', '.claude/state.json']) {
      expect(rewrite(kept)).toBe(kept);
    }
  });

  test('reports each line of the grep output that names a moved file', () => {
    const grep = ['a.sh\u00001\u0000cat .claude/process.md', 'a.sh\u00002\u0000cat ~/.claude/process.md', 'b c.md\u00007\u0000../.claude/opinions/x'].join('\n');
    expect(staleReferences(grep, moved)).toEqual([{path: 'a.sh', line: 1}, {path: 'b c.md', line: 7}]);
    expect(staleReferences('', moved)).toEqual([]);
  });
});

describe('migrate and the references outside the config', () => {
  const read = (root: string, file: string) => readFileSync(join(root, file), 'utf-8');

  test('the process doc and a root CLAUDE.md name the new paths, and the lock still matches the pack file', () => {
    const root = legacyRepo();
    writeFileSync(join(root, '.claude/process.md'), 'Config: `.claude/workloop.config.json`.\n');
    writeFileSync(join(root, '.claude/opinions/docs.md'), 'See .claude/process.md.\n');
    writeFileSync(join(root, '.claude/forger.lock.json'), JSON.stringify({packs: [{id: 'docs', version: '1', files: [{path: '.claude/opinions/docs.md', sha256: sha256('See .claude/process.md.\n')}]}]}));
    writeFileSync(join(root, 'CLAUDE.md'), 'Read .claude/process.md first, then [the backlog](./.claude/backlog.json). Keep ~/.claude/process.md and .claude/settings.local.json.\n');
    symlinkSync('CLAUDE.md', join(root, 'AGENTS.md'));
    const r = runMigrate(root, execRunner(root));
    expect(read(root, '.forger/process.md')).toBe('Config: `.forger/workloop.config.json`.\n');
    expect(read(root, 'CLAUDE.md')).toBe('Read .forger/process.md first, then [the backlog](./.forger/backlog.json). Keep ~/.claude/process.md and .claude/settings.local.json.\n');
    expect(lstatSync(join(root, 'AGENTS.md')).isSymbolicLink()).toBe(true);
    expect(r.rewritten).toEqual(['.forger/opinions/docs.md', '.forger/process.md', 'CLAUDE.md']);
    expect(read(root, '.forger/forger.lock.json')).toContain(sha256('See .forger/process.md.\n'));
    expect(r.next).toBe('forger setup --upgrade');
  });

  test('another tracked file with an old path is listed and unchanged', () => {
    const root = legacyRepo();
    const script = 'echo start\ncat "$ROOT/.claude/backlog.json" ~/.claude/backlog.json\ncat .claude/settings.local.json\n';
    writeFileSync(join(root, 'run.sh'), script);
    execSync('git add run.sh', {cwd: root});
    const r = runMigrate(root, execRunner(root));
    expect(r.stale).toEqual([{path: 'run.sh', line: 2}]);
    expect(read(root, 'run.sh')).toBe(script);
  });

  test("a worker_command from another plugin is named with the value to use", () => {
    const root = legacyRepo();
    writeFileSync(join(root, '.claude/workloop.config.json'), '{"worker_command":"other:auto-ticket"}');
    rmSync(join(root, '.claude/forger.lock.json'));
    execSync('git rm -q --cached .claude/forger.lock.json', {cwd: root});
    const out = formatMigrate(runMigrate(root, execRunner(root)));
    expect(out).toContain('"other:auto-ticket" is not forger\'s; set it to "forger:auto-ticket"');
    expect(out).toEndWith('next: forger setup');
  });

  test("forger's own worker_command, however it is spelled, is not warned about", () => {
    for (const command of ['forger:auto-ticket', '/forger:auto-ticket', 'forger-auto-ticket']) {
      expect(foreignWorkerCommand(JSON.stringify({worker_command: command}))).toBeNull();
    }
  });

  test('a second run changes nothing', () => {
    const root = legacyRepo();
    writeFileSync(join(root, 'CLAUDE.md'), 'Read .claude/process.md.\n');
    writeFileSync(join(root, '.claude/process.md'), 'x\n');
    execSync('git add CLAUDE.md', {cwd: root});
    runMigrate(root, execRunner(root));
    const snapshot = () => execSync('git status --porcelain && git diff', {cwd: root, encoding: 'utf-8'}) + read(root, 'CLAUDE.md');
    const before = snapshot();
    const second = runMigrate(root, execRunner(root));
    expect(second).toMatchObject({status: 'nothing', rewritten: [], next: null});
    expect(snapshot()).toBe(before);
  });
});

describe('formatMigrate', () => {
  test('lists each move, each kept name and each ignore line, or says there is nothing', () => {
    expect(formatMigrate({status: 'nothing', moved: [], skipped: [], gitignoreAdded: [], rewritten: [], stale: [], workerCommand: null, next: null})).toBe('nothing to migrate');
    const full = formatMigrate({
      status: 'migrated', moved: ['a.json'], skipped: ['b.json'], gitignoreAdded: ['.forger/x'],
      rewritten: ['CLAUDE.md'], stale: [{path: 'ci.sh', line: 2}], workerCommand: {current: 'other:run', use: 'forger:auto-ticket'}, next: 'forger setup',
    });
    expect(full.split('\n')).toEqual([
      'moved   .claude/a.json -> .forger/a.json',
      'kept    .claude/b.json (.forger/b.json already exists)',
      'ignored .forger/x',
      'updated CLAUDE.md',
      'stale   ci.sh:2 (names a path in .claude/; not changed)',
      'warning: worker_command "other:run" is not forger\'s; set it to "forger:auto-ticket" in .forger/workloop.config.json',
      'next: forger setup',
    ]);
  });
});
