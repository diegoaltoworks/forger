import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {checkTicketCriteria, parseAllEvents} from '../../loop';
import type {CommandRunner} from '../../ports';
import {approvalFor} from '../../supervisor';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(uses: Record<string, string>, config: object = {}, files: Record<string, unknown> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-deps-file-')));
  dirs.push(root);
  const all = {
    '.forger/workloop.config.json': {tracker: {kind: 'github', label: 'ready-for-agent'}, ...config},
    'package.json': {dependencies: uses},
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(join(root, path, '..'), {recursive: true});
    writeFileSync(join(root, path), JSON.stringify(content));
  }
  process.chdir(root);
  return root;
}

interface Issue {
  number: number;
  title: string;
  body: string;
  labels: string[];
}

/** A registry that knows `latest` for each package, and a tracker that keeps what it is told to file. */
function world(latest: Record<string, string>, open: Issue[] = []) {
  const issues = [...open];
  const filed: Issue[] = [];
  const calls: string[] = [];
  const run: CommandRunner = cmd => {
    calls.push(cmd);
    const view = /^npm view '([^']+)' versions time dist-tags/.exec(cmd);
    if (view) {
      const version = latest[view[1] ?? ''] ?? '';
      return JSON.stringify({versions: version, time: {[version]: '2020-01-01T00:00:00.000Z'}, 'dist-tags': {latest: version}});
    }
    const notes = /^npm view '([^']+)' repository\.url homepage/.exec(cmd);
    if (notes) return JSON.stringify({'repository.url': `git+https://github.com/o/${notes[1]}.git`});
    if (cmd.startsWith('gh issue list')) return JSON.stringify(issues.map(i => ({...i, labels: i.labels.map(name => ({name}))})));
    if (cmd.startsWith('gh issue create')) {
      const [, title = '', body = ''] = /^gh issue create --title '([^']*)' --body '((?:[^']|'\\'')*)'/.exec(cmd)!;
      const labels = [...cmd.slice(cmd.lastIndexOf("--body '")).matchAll(/--label '([^']+)'/g)].flatMap(m => m[1] ?? []);
      const issue = {number: 101 + filed.length, title, body: body.replaceAll("'\\''", "'"), labels};
      filed.push(issue);
      issues.push(issue);
      return `https://example.test/o/r/issues/${issue.number}\n`;
    }
    if (cmd.startsWith('gh pr list')) return '[]';
    return '';
  };
  return {run, filed, calls};
}

async function deps(run: CommandRunner, argv = ['--file', '--json']): Promise<{out: string; err: string; code: number}> {
  const out: string[] = [];
  const err: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')));
  process.exitCode = 0;
  try {
    await main(['deps', ...argv], {run});
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {out: out.join('\n'), err: err.join('\n'), code: Number(process.exitCode ?? 0)};
}

const events = (root: string) => {
  const dir = join(root, '.forger');
  const file = readdirSync(dir).find(f => f.includes('events'));
  return file ? parseAllEvents(readFileSync(join(dir, file), 'utf-8')) : [];
};

const open = (number: number, title: string): Issue => ({number, title, body: '', labels: ['dependencies']});

describe('work deps --file', () => {
  test('the patch and minor bumps become one ticket whose body lists each bump from and to', async () => {
    project({a: '1.0.0', b: '2.0.0', c: '1.0.0'});
    const w = world({a: '1.0.1', b: '2.3.0', c: '2.0.0'});
    expect((await deps(w.run)).code).toBe(0);
    const [combined] = w.filed;
    expect(combined?.title).toBe('Update dependencies: patch and minor bumps');
    expect(combined?.body).toContain('- `a` 1.0.0 -> 1.0.1 in `.`');
    expect(combined?.body).toContain('- `b` 2.0.0 -> 2.3.0 in `.`');
    expect(combined?.body).not.toContain('`c`');
    expect(combined?.labels).toEqual(['dependencies', 'ready-for-agent']);
  });

  test("the combined ticket's acceptance passes the ticket check", async () => {
    for (const audit of [undefined, 'bun audit --audit-level=high', 'audit']) {
      project({a: '1.0.0'}, {}, audit ? {'.forger/safety.json': {migration_paths: [], data_test_paths: [], audit_command: audit}} : {});
      const w = world({a: '1.0.1'});
      expect((await deps(w.run)).code).toBe(0);
      const check = checkTicketCriteria(w.filed[0]?.body ?? '');
      expect(check.problems).toEqual([]);
      expect(check.criteria).toHaveLength(audit ? 3 : 2);
      if (audit) expect(w.filed[0]?.body).toContain(`${audit}\` exits 0`);
    }
  });

  test('each major becomes its own ticket with checkable acceptance', async () => {
    project({fast: '1.0.0', clean: '3.0.0'});
    const w = world({fast: '2.0.0', clean: '4.1.0'});
    await deps(w.run);
    expect(w.filed.map(f => f.title)).toEqual(['Update clean to major 4', 'Update fast to major 2']);
    for (const f of w.filed) {
      expect(checkTicketCriteria(f.body).problems).toEqual([]);
      expect(f.labels).toEqual(['dependencies', 'ready-for-agent']);
    }
    expect(w.filed[1]?.body).toContain('- `fast` 1.0.0 -> 2.0.0 in `.`');
    expect(w.filed[1]?.body).toContain('Release notes: https://github.com/o/fast/releases');
  });

  test('a run files no more tickets than deps.max_tickets and prints the rest as waiting', async () => {
    project({a: '1.0.0', near: '1.0.0', far: '1.0.0'}, {deps: {max_tickets: 2}});
    const w = world({a: '1.0.1', near: '2.0.0', far: '5.0.0'});
    const {out} = await deps(w.run);
    expect(w.filed.map(f => f.title)).toEqual(['Update dependencies: patch and minor bumps', 'Update far to major 5']);
    expect(JSON.parse(out).waiting).toEqual(['Update near to major 2']);
  });

  test('a major with an open dependency ticket is not filed again', async () => {
    project({lib: '1.0.0'});
    const w = world({lib: '3.0.0'}, [open(7, 'Update lib to major 2')]);
    const {out, code} = await deps(w.run, ['--file']);
    expect(code).toBe(0);
    expect(w.filed).toEqual([]);
    expect(out).toContain('Update lib to major 3 (#7)');
  });

  test('an open combined ticket holds a new combined ticket', async () => {
    project({a: '1.0.0', lib: '1.0.0'});
    const w = world({a: '1.0.1', lib: '2.0.0'}, [open(8, 'Update dependencies: patch and minor bumps')]);
    const {out} = await deps(w.run);
    expect(w.filed.map(f => f.title)).toEqual(['Update lib to major 2']);
    expect(JSON.parse(out).held).toEqual([{title: 'Update dependencies: patch and minor bumps', by: 8}]);
  });

  test('a plan with no bump and no major files nothing and exits 0', async () => {
    const root = project({a: '1.0.0'});
    const w = world({a: '1.0.0'});
    const {out, code} = await deps(w.run);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual({measured: true, filed: [], held: [], waiting: []});
    expect(w.calls.some(c => c.startsWith('gh '))).toBe(false);
    expect(events(root)).toEqual([]);
  });

  test('filing records a deps_filed event with the tickets', async () => {
    const root = project({a: '1.0.0', lib: '1.0.0'});
    await deps(world({a: '1.0.1', lib: '2.0.0'}).run);
    expect(events(root).map(e => [e.event, e.filed])).toEqual([['deps_filed', [101, 102]]]);
  });

  test('the approval table answers alone and report for file_deps_tickets', () => {
    expect(approvalFor('file_deps_tickets')).toBe('alone_and_report');
    expect(approvalFor('file_deps_tickets', 'supervisor')).toBe('owner');
  });

  test('a tracker that refuses a filing is named, and the exit is 1', async () => {
    project({a: '1.0.0'});
    const w = world({a: '1.0.1'});
    const {err, code} = await deps(cmd => {
      if (cmd.startsWith('gh issue create')) throw new Error('no access');
      return w.run(cmd);
    });
    expect(code).toBe(1);
    expect(err).toContain('could not file "Update dependencies: patch and minor bumps": no access');
  });

  test('deps with both --plan and --file is refused', async () => {
    project({a: '1.0.0'});
    expect((await deps(world({a: '1.0.0'}).run, ['--plan', '--file'])).code).toBe(1);
  });
});
