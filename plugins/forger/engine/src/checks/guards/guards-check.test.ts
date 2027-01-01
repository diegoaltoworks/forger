import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {runGuardsCheck} from './guards-check';
import type {CommandRunner} from '../../ports';
import {githubTracker} from '../../tracker';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const SKIP = ['sk', 'ip'].join('');
const ONLY = ['on', 'ly'].join('');
const BASELINE = '.forger/coverage-baseline.json';

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-guards-'));
  dirs.push(root);
  const all = {'.forger/testing.json': JSON.stringify({coverage_baseline: BASELINE, test_paths: ['**/*.test.ts']}), ...files};
  for (const [name, body] of Object.entries(all)) {
    mkdirSync(join(root, name, '..'), {recursive: true});
    writeFileSync(join(root, name), body);
  }
  return root;
}

function git(opts: {diff?: string; untracked?: string; base?: Record<string, string>; patch?: string; branch?: string; body?: string}): CommandRunner {
  return cmd => {
    if (cmd.startsWith('git merge-base')) return 'abc123';
    if (cmd.startsWith('git rev-parse')) return opts.branch ?? 'feat/issue-9';
    if (cmd.startsWith('git diff --name-status')) return opts.diff ?? '';
    if (cmd.startsWith('git diff -U0')) return opts.patch ?? '';
    if (cmd.startsWith('git ls-files')) return opts.untracked ?? '';
    if (cmd.startsWith('gh issue view')) {
      if (opts.body === undefined) throw new Error('no gh');
      return opts.body;
    }
    const shown = /^git show '[^:]*:(.+)'$/.exec(cmd);
    return shown ? (opts.base?.[shown[1] ?? ''] ?? '') : '';
  };
}

const lowered = {diff: `M\t${BASELINE}`, base: {[BASELINE]: '{"line_coverage": 90}'}};

describe('runGuardsCheck', () => {
  test('a lowered baseline fails and names the file and both values', () => {
    const out = runGuardsCheck(repo({[BASELINE]: '{"line_coverage": 80}'}), git(lowered));
    expect(out.map(f => f.file)).toEqual([BASELINE]);
    expect(out[0]?.detail).toContain('from 90 to 80');
  });

  test('a raised baseline passes', () => {
    expect(runGuardsCheck(repo({[BASELINE]: '{"line_coverage": 95}'}), git(lowered))).toEqual([]);
  });

  test('the ticket Decisions naming the guard file let it through', () => {
    const body = `## Decisions\n\n- owner: ${BASELINE} may drop\n`;
    const run = git({...lowered, body});
    expect(runGuardsCheck(repo({[BASELINE]: '{"line_coverage": 80}'}), run, githubTracker(run))).toEqual([]);
  });

  test('a branch that is not a ticket branch gets no decisions', () => {
    const body = `## Decisions\n\n- owner: ${BASELINE}\n`;
    const run = git({...lowered, body, branch: 'main'});
    expect(runGuardsCheck(repo({[BASELINE]: '{"line_coverage": 80}'}), run, githubTracker(run))).toHaveLength(1);
  });

  test('a ticket that cannot be read excuses nothing', () => {
    const run = git(lowered);
    expect(runGuardsCheck(repo({[BASELINE]: '{"line_coverage": 80}'}), run, githubTracker(run))).toHaveLength(1);
  });

  test('a testing config that is not JSON falls back to the default test globs and no guard', () => {
    const root = repo({'.forger/testing.json': 'not json', 'a.test.ts': 'it("a")'});
    const patch = `@@ -1,0 +1,1 @@\n+it.${ONLY}("a")`;
    expect(runGuardsCheck(root, git({diff: 'M\ta.test.ts', patch})).map(f => f.file)).toEqual(['a.test.ts']);
  });

  test('deleting a guard file or a test file fails, a moved test file does not', () => {
    const root = repo({});
    expect(runGuardsCheck(root, git({diff: `D\t${BASELINE}`})).map(f => f.rule)).toEqual(['guard-deleted']);
    expect(runGuardsCheck(root, git({diff: 'D\ta/x.test.ts'})).map(f => f.rule)).toEqual(['test-deleted']);
    expect(runGuardsCheck(repo({'b/x.test.ts': 'x'}), git({diff: 'D\ta/x.test.ts\nA\tb/x.test.ts'}))).toEqual([]);
    expect(runGuardsCheck(repo({'a/x.integration.test.ts': 'x'}), git({diff: 'D\ta/x.test.ts\nA\ta/x.integration.test.ts'}))).toEqual([]);
  });

  test('a skip added to a changed test and a skip in a new test fail', () => {
    const root = repo({'a.test.ts': 'it("a")', 'n.test.ts': `a\ntest.${SKIP}("b")`});
    const patch = `@@ -1,0 +1,1 @@\n+it.${ONLY}("a")`;
    const out = runGuardsCheck(root, git({diff: 'M\ta.test.ts', untracked: 'n.test.ts', patch}));
    expect(out.map(f => [f.file, f.line])).toEqual([['a.test.ts', 1], ['n.test.ts', 2]]);
  });

  describe('the budgets baseline', () => {
    const BB = '.forger/budgets-baseline.json';
    const budgets = JSON.stringify({budgets: [{name: 'bundle', command: 'size', direction: 'down'}, {name: 'speed', command: 'fps', direction: 'up'}]});
    const base = {[BB]: '{"bundle": 100, "speed": 60}', '.forger/budgets.json': budgets};
    const at = (now: string) => runGuardsCheck(repo({[BB]: now, '.forger/budgets.json': budgets}), git({diff: `M\t${BB}`, base}));

    test('the budgets baseline is a guard file', () => {
      const out = at('{"bundle": 120, "speed": 60}');
      expect(out.map(f => f.file)).toEqual([BB]);
      expect(out[0]?.detail).toContain('from 100 to 120');
    });

    test('a number moving the good way, by its own direction, passes', () => {
      expect(at('{"bundle": 90, "speed": 70}')).toEqual([]);
    });

    test('budgets that cannot be parsed make every change a loosening', () => {
      const out = runGuardsCheck(repo({[BB]: '{"bundle": 90, "speed": 70}', '.forger/budgets.json': 'not json'}), git({diff: `M\t${BB}`, base: {[BB]: '{"bundle": 100, "speed": 60}', '.forger/budgets.json': 'not json'}}));
      expect(out).toHaveLength(2);
    });

    test('direction up fails a smaller number and a removed budget fails', () => {
      expect(at('{"bundle": 100, "speed": 50}')).toHaveLength(1);
      expect(at('{"bundle": 100}')).toHaveLength(1);
    });
  });

  describe('the journeys baseline', () => {
    const JB = '.forger/journeys-baseline.json';
    const base = {[JB]: '{"sign up": 10}'};
    const at = (now: string) => runGuardsCheck(repo({[JB]: now, '.forger/journeys.json': '{"journeys": []}'}), git({diff: `M\t${JB}`, base}));

    test('a slower recorded time is a loosened guard, a faster one passes', () => {
      expect(at('{"sign up": 12}').map(f => f.file)).toEqual([JB]);
      expect(at('{"sign up": 8}')).toEqual([]);
    });

    test('a baseline that was not JSON before has no recorded times to loosen', () => {
      const out = runGuardsCheck(repo({[JB]: '{"sign up": 12}', '.forger/journeys.json': '{"journeys": []}'}), git({diff: `M\t${JB}`, base: {[JB]: 'not json'}}));
      expect(out).toEqual([]);
    });
  });
});

describe('a budget set member the tree no longer lists', () => {
  test('may leave the baseline without loosening it', () => {
    const BB = '.forger/budgets-baseline.json';
    const budgets = JSON.stringify({budgets: [{name: 'trips', members: 'list-entries', command: 'count-trips', direction: 'down'}]});
    const now = '{"trips/a": 1, "trips/total": 1}';
    const runner = git({diff: `M\t${BB}`, base: {[BB]: '{"trips/a": 1, "trips/b": 2, "trips/total": 3}', '.forger/budgets.json': budgets}});
    const run: CommandRunner = cmd => (cmd.includes('list-entries') ? 'a\nforger-budget-exit:0\n' : runner(cmd));
    expect(runGuardsCheck(repo({[BB]: now, '.forger/budgets.json': budgets}), run)).toEqual([]);
  });
});
