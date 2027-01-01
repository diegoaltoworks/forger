import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {BudgetsConfigError, parseBudgetBaseline, parseBudgets} from './budgets';
import {runBudgetsCheck, runBudgetsReport, updateBudgetsBaseline} from './run';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const b = (name: string, command: string, direction = 'down') => ({name, command, direction});

function repo(budgets: object[] | null, baseline: object | null = null): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-budgets-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  if (budgets !== null) writeFileSync(join(root, '.forger/budgets.json'), JSON.stringify({budgets}));
  if (baseline !== null) writeFileSync(join(root, '.forger/budgets-baseline.json'), JSON.stringify(baseline));
  return root;
}

/** Canned shell: the output and exit status by the budget command a call wraps. */
function shell(results: Record<string, {out: string; code?: number}>): CommandRunner {
  return cmd => {
    const hit = Object.keys(results).find(c => cmd.includes(c));
    if (hit === undefined) throw new Error('unexpected command');
    return `${results[hit]?.out}\nforger-budget-exit:${results[hit]?.code ?? 0}\n`;
  };
}

describe('runBudgetsCheck', () => {
  test('a number worse than the baseline is a finding with both numbers', () => {
    const {findings} = runBudgetsCheck(repo([b('bundle', 'size')], {bundle: 100}), shell({size: {out: 'building\n120'}}));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.opinion).toBe('testing.budget-ratchet');
    expect(findings[0]?.detail).toContain('120');
    expect(findings[0]?.detail).toContain('100');
  });

  test('a number that does not cross the baseline is no finding', () => {
    const root = repo([b('bundle', 'size'), b('type-errors', 'errs')], {bundle: 100, 'type-errors': 4});
    const out = runBudgetsCheck(root, shell({size: {out: '100'}, errs: {out: '3'}}));
    expect(out).toEqual({findings: [], gaps: []});
  });

  test('direction up treats a smaller number as worse', () => {
    const root = repo([b('speed', 'fps', 'up')], {speed: 60});
    expect(runBudgetsCheck(root, shell({fps: {out: '59'}})).findings).toHaveLength(1);
    expect(runBudgetsCheck(root, shell({fps: {out: '61'}})).findings).toEqual([]);
  });

  test('output that is not a number is a finding', () => {
    const {findings} = runBudgetsCheck(repo([b('bundle', 'size')], {bundle: 100}), shell({size: {out: 'done'}}));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.detail).toContain('not a number');
  });

  test('a command that fails is a finding', () => {
    const {findings} = runBudgetsCheck(repo([b('bundle', 'size')], {bundle: 100}), shell({size: {out: 'boom', code: 2}}));
    expect(findings[0]?.detail).toContain('exited 2');
  });

  test('a command that cannot be run is a finding', () => {
    const run: CommandRunner = () => {
      throw new Error('no shell');
    };
    expect(runBudgetsCheck(repo([b('bundle', 'size')], {bundle: 1}), run).findings[0]?.detail).toContain('no shell');
  });

  test('a budget with no baseline entry is a gap', () => {
    const {findings, gaps} = runBudgetsCheck(repo([b('bundle', 'size')]), shell({size: {out: '5'}}));
    expect(findings).toEqual([]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.detail).toContain('--update');
  });

  test('no budgets file or an empty list is nothing to report', () => {
    expect(runBudgetsCheck(repo(null), shell({}))).toEqual({findings: [], gaps: []});
    expect(runBudgetsCheck(repo([]), shell({}))).toEqual({findings: [], gaps: []});
  });
});

describe('updateBudgetsBaseline', () => {
  const written = (root: string) => JSON.parse(readFileSync(join(root, '.forger/budgets-baseline.json'), 'utf-8'));

  test('update never writes a worse number', () => {
    const root = repo([b('bundle', 'size')], {bundle: 100});
    const update = updateBudgetsBaseline(root, shell({size: {out: '120'}}));
    expect(update.refused).toHaveLength(1);
    expect(update.refused[0]).toContain('120');
    expect(written(root)).toEqual({bundle: 100});
  });

  test('update records a new budget and a better number', () => {
    const root = repo([b('bundle', 'size'), b('speed', 'fps', 'up'), b('fresh', 'new')], {bundle: 100, speed: 60});
    const update = updateBudgetsBaseline(root, shell({size: {out: '90'}, fps: {out: '70'}, new: {out: '7'}}));
    expect(update.moved.sort()).toEqual(['bundle', 'fresh', 'speed']);
    expect(written(root)).toEqual({bundle: 90, fresh: 7, speed: 70});
  });

  test('update leaves an equal number and an unmeasurable budget alone', () => {
    const root = repo([b('bundle', 'size'), b('bad', 'junk')], {bundle: 100});
    const update = updateBudgetsBaseline(root, shell({size: {out: '100'}, junk: {out: 'x'}}));
    expect(update.moved).toEqual([]);
    expect(update.refused).toHaveLength(1);
  });
});

describe('parsing', () => {
  test('a budget without a direction names itself in the error', () => {
    expect(() => parseBudgets(JSON.stringify({budgets: [{name: 'x', command: 'c'}]}))).toThrow(BudgetsConfigError);
    expect(() => parseBudgets(JSON.stringify({budgets: [{name: 'x', command: 'c'}]}))).toThrow('"x"');
  });

  test('two budgets with one name, and a non-number baseline, are errors', () => {
    expect(() => parseBudgets(JSON.stringify({budgets: [b('x', 'c'), b('x', 'd')]}))).toThrow('two budgets');
    expect(() => parseBudgetBaseline('{"x": "1"}')).toThrow('must be a number');
    expect(() => parseBudgets('nope')).toThrow('not valid JSON');
    expect(() => parseBudgets('{}')).toThrow('"budgets"');
  });
});

describe('budget sets', () => {
  const set = {name: 'trips', members: 'list-entries', command: 'count-trips', direction: 'down'};
  const recorded = {'trips/a': 5, 'trips/b': 5, 'trips/total': 10};
  const measured = (members: string, lines: string) => shell({'list-entries': {out: members}, 'count-trips': {out: lines}});
  const written = (root: string) => JSON.parse(readFileSync(join(root, '.forger/budgets-baseline.json'), 'utf-8'));
  const check = (baseline: object | null, members: string, lines: string) => runBudgetsCheck(repo([set], baseline), measured(members, lines));

  test('a set member worse than its recorded number is a finding with the key and both numbers', () => {
    const {findings} = check(recorded, 'a\nb', 'a 7\nb 3');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.detail).toContain('"trips/a" is 7, above its recorded 5');
  });

  test('a member listed by members and missing from the measure output is a finding', () => {
    const {findings} = check(recorded, 'a\nb\nGET /users', 'a 5\nb 5');
    expect(findings.map(f => f.rule)).toEqual(['budget-member-unmeasured']);
    expect(findings[0]?.detail).toContain('GET /users');
  });

  test('a new measured member with no recorded number is a gap', () => {
    const {gaps} = check(recorded, 'a\nb\nGET /users', 'a 5\nb 5\nGET /users 2');
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.modality).toBe('SHOULD');
    expect(gaps[0]?.detail).toContain('"trips/GET /users" has no recorded number');
    expect(gaps[0]?.detail).toContain('--update');
  });

  test('update drops a recorded member that members no longer lists and reports it', () => {
    const root = repo([set], recorded);
    const update = updateBudgetsBaseline(root, measured('a', 'a 5'));
    expect(update.removed).toEqual(['trips/b']);
    expect(update.refused).toEqual([]);
    expect(written(root)).toEqual({'trips/a': 5, 'trips/total': 5});
  });

  test('removing a member is not worse when larger is better', () => {
    const up = {...set, direction: 'up'};
    expect(runBudgetsCheck(repo([up], recorded), measured('a', 'a 5')).findings).toEqual([]);
    const root = repo([up], recorded);
    const update = updateBudgetsBaseline(root, measured('a', 'a 4'));
    expect(update.refused).toHaveLength(2);
    expect(written(root)).toEqual({'trips/a': 5, 'trips/total': 5});
  });

  test('a set total worse than its recorded total is a finding while every member holds', () => {
    const {findings} = check(recorded, 'a\nb\nc', 'a 5\nb 5\nc 2');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.detail).toContain('"trips/total" is 12, above its recorded 10');
  });

  test('update records members and total, and never a worse one', () => {
    const fresh = repo([set]);
    expect(updateBudgetsBaseline(fresh, measured('a\nb', 'a 2\nb 3')).moved).toEqual(['trips/a', 'trips/b', 'trips/total']);
    expect(written(fresh)).toEqual({'trips/a': 2, 'trips/b': 3, 'trips/total': 5});
    const root = repo([set], recorded);
    expect(updateBudgetsBaseline(root, measured('a\nb\nc', 'a 6\nb 5\nc 1')).refused).toHaveLength(2);
    expect(written(root)).toEqual({...recorded, 'trips/c': 1});
  });

  test('an unmeasured member leaves the total unjudged and unrecorded', () => {
    const root = repo([set], recorded);
    const update = updateBudgetsBaseline(root, measured('a\nb', 'a 1'));
    expect(update.refused).toHaveLength(1);
    expect(written(root)).toEqual({...recorded, 'trips/a': 1});
  });

  test('a measure line that is not a key and a number is a finding', () => {
    for (const line of ['warming up', '7', 'a 5']) {
      const {findings} = check(recorded, 'a\nb', `a 5\nb 5\n${line}`);
      expect(findings.map(f => f.rule)).toEqual(['budget-unmeasurable']);
      expect(findings[0]?.detail).toContain(line);
    }
    expect(updateBudgetsBaseline(repo([set], recorded), measured('a\nb', 'a 5\nb 5\noops')).refused[0]).toContain('oops');
  });

  test('a members command that fails, lists nothing or lists "total" is a finding', () => {
    for (const out of [{out: '', code: 1}, {out: ''}, {out: 'total'}]) {
      const root = repo([set], recorded);
      const run = shell({'list-entries': out, 'count-trips': {out: 'a 5'}});
      expect(runBudgetsCheck(root, run).findings.map(f => f.rule)).toEqual(['budget-unmeasurable']);
      expect(updateBudgetsBaseline(root, run).removed).toEqual([]);
    }
  });

  test('the report gives each member its number', () => {
    const root = repo([set, b('bundle', 'size')], recorded);
    const run = shell({'list-entries': {out: 'a\nb'}, 'count-trips': {out: 'a 5'}, size: {out: '9'}});
    expect(runBudgetsReport(root, run).budgets).toEqual([
      {name: 'trips', members: {a: 5, b: null}, total: null},
      {name: 'bundle', value: 9},
    ]);
  });

  test('a single-number budget is judged as before', () => {
    const {findings, gaps} = check(null, 'a', 'a 1');
    expect([findings, gaps.length]).toEqual([[], 2]);
    const single = runBudgetsCheck(repo([b('bundle', 'size')], {bundle: 100}), shell({size: {out: '120'}}));
    expect(single.findings[0]?.detail).toBe('budget "bundle" is 120, above its recorded 100 (down is better)');
  });

  test('a budget may not take a name a set records under', () => {
    expect(() => parseBudgets(JSON.stringify({budgets: [set, b('trips/a', 'c')]}))).toThrow('takes a name');
    expect(() => parseBudgets(JSON.stringify({budgets: [{...set, members: 3}]}))).toThrow('"members"');
  });
});

describe('a command the shell cannot run', () => {
  const failing = (ok: string | null): CommandRunner => cmd => {
    if (ok !== null && cmd.includes(ok)) return 'a\nforger-budget-exit:0\n';
    throw new Error('spawn failed');
  };
  const set = {name: 'trips', members: 'list-entries', command: 'count-trips', direction: 'down'};

  test('is a finding for a number, a member list and a member count', () => {
    for (const [budget, ok] of [[b('bundle', 'size'), null], [set, null], [set, 'list-entries']] as const) {
      const {findings} = runBudgetsCheck(repo([budget]), failing(ok));
      expect(findings[0]?.detail).toContain('could not be run: spawn failed');
    }
  });
});
