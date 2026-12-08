import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(config: object, uses: Record<string, string> = {lib: '1.0.0'}): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-deps-advisory-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger/workloop.config.json'), JSON.stringify(config));
  writeFileSync(join(root, 'package.json'), JSON.stringify({dependencies: uses}));
  process.chdir(root);
}

const OLD = '2020-01-01T00:00:00.000Z';
const YOUNG = new Date().toISOString();

/** `lib` has 1.0.1 ripe, then 1.0.2 and 1.0.3 inside the cooldown. */
function world(advisories: string) {
  const filed: string[] = [];
  const run: CommandRunner = cmd => {
    if (cmd === 'audit --json') return advisories;
    if (cmd.startsWith("npm view 'lib' versions")) {
      const time = {'1.0.0': OLD, '1.0.1': OLD, '1.0.2': YOUNG, '1.0.3': YOUNG};
      return JSON.stringify({versions: Object.keys(time), time, 'dist-tags': {latest: '1.0.3'}});
    }
    if (cmd.startsWith('gh issue create')) {
      filed.push(cmd);
      return 'https://example.test/o/r/issues/1\n';
    }
    if (cmd.startsWith('gh issue list') || cmd.startsWith('gh pr list')) return '[]';
    return '';
  };
  return {run, filed};
}

async function deps(run: CommandRunner, argv = ['--plan', '--json']): Promise<{out: string; err: string; code: number}> {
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

const configured = {deps: {advisory_command: 'audit --json'}};
const advisory = JSON.stringify([{id: 'GHSA-aaaa', package: 'lib', fixed: '1.0.2'}]);

describe('work deps with an advisory command', () => {
  test('a release that fixes an advisory affecting the project is the target despite the cooldown', async () => {
    project(configured);
    const plan = JSON.parse((await deps(world(advisory).run)).out);
    expect(plan.bumps.map((m: {target: string}) => m.target)).toEqual(['1.0.2']);
    expect(plan.held.map((h: {version: string}) => h.version)).toEqual(['1.0.3']);
  });

  test('the plan entry of such a release names the advisory', async () => {
    project(configured);
    const w = world(advisory);
    expect(JSON.parse((await deps(w.run)).out).bumps[0].advisories).toEqual(['GHSA-aaaa']);
    expect((await deps(w.run, ['--plan'])).out).toContain('fixes GHSA-aaaa');
    await deps(w.run, ['--file']);
    expect(w.filed[0]).toContain('- `lib` 1.0.0 -> 1.0.2 in `.`, fixes advisory GHSA-aaaa');
  });

  test('with no advisory command the plan says advisories are not measured and the cooldown holds', async () => {
    project({});
    const plan = JSON.parse((await deps(world(advisory).run)).out);
    expect(plan.not_measured).toContainEqual({what: 'advisories', why: 'no deps.advisory_command is configured'});
    expect(plan.bumps.map((m: {target: string}) => m.target)).toEqual(['1.0.1']);
  });

  test('an advisory the version in use is past, or about another package, changes no target', async () => {
    project(configured);
    const w = world(JSON.stringify([{id: 'OLD-1', package: 'lib', fixed: '0.9.0'}, {id: 'DEEP-1', package: 'deep', fixed: '2.0.0'}]));
    const plan = JSON.parse((await deps(w.run)).out);
    expect(plan.bumps).toEqual([{name: 'lib', target: '1.0.1', in: [{dir: '.', version: '1.0.0'}]}]);
    expect(plan.not_measured).toContainEqual({what: 'advisory DEEP-1', why: 'deep is not a direct dependency'});
  });

  test('an advisory answer of another shape fails the plan', async () => {
    project(configured);
    for (const answer of ['nope', '{}', '[{"package": "lib"}]']) {
      const {code, err} = await deps(world(answer).run);
      expect(code).toBe(1);
      expect(err).toContain('deps.advisory_command');
    }
  });
});
