import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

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

function project(uses: Record<string, string>): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-deps-bots-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger/workloop.config.json'), '{}');
  writeFileSync(join(root, 'package.json'), JSON.stringify({dependencies: uses}));
  process.chdir(root);
}

const pr = (number: number, title: string, login = 'app/dependabot', files = ['package.json', 'bun.lock']) => ({number, title, author: {login}, files: files.map(path => ({path}))});

interface World {
  prs: ReturnType<typeof pr>[];
  /** The root manifest on the base branch, newest commit first. */
  base?: Record<string, string>[];
  latest?: Record<string, string>;
  tickets?: string[];
}

function world({prs, base = [{}], latest = {}, tickets = []}: World) {
  const closed: string[] = [];
  const filed: string[] = [];
  const run: CommandRunner = cmd => {
    if (cmd.startsWith('gh pr list')) return JSON.stringify(prs);
    if (cmd.startsWith('gh pr close')) {
      closed.push(cmd);
      return '';
    }
    if (cmd.startsWith('gh api')) return '40\n';
    if (cmd.startsWith('git ls-tree')) return 'package.json\nREADME.md\n';
    if (cmd.startsWith('git log')) return base.map((_, i) => `c${i}`).join('\n');
    const show = /^git show '(?:origin\/main|c(\d+)):package\.json'$/.exec(cmd);
    if (show) return JSON.stringify({dependencies: base[Number(show[1] ?? 0)]});
    if (cmd.startsWith('gh issue list')) return JSON.stringify(tickets.map((title, i) => ({number: i + 1, title, labels: [], body: ''})));
    const view = /^npm view '([^']+)' versions time/.exec(cmd);
    if (view) {
      const version = latest[view[1] ?? ''] ?? '';
      return JSON.stringify({versions: version, time: {[version]: '2020-01-01T00:00:00.000Z'}, 'dist-tags': {latest: version}});
    }
    if (cmd.startsWith('gh issue create')) return `https://example.test/o/r/issues/${filed.push(cmd)}\n`;
    return '';
  };
  return {run, closed, filed};
}

async function deps(run: CommandRunner, argv = ['--close-superseded', '--json']): Promise<{out: string; err: string; code: number}> {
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

describe('dependency bot pull requests', () => {
  test('a ticket names the open bot pull requests whose bump it covers', async () => {
    project({a: '1.0.0', lib: '1.0.0'});
    const w = world({
      latest: {a: '1.2.0', lib: '3.0.0'},
      prs: [
        pr(11, 'build(deps): bump a from 1.0.0 to 1.1.0'),
        pr(12, 'Bump a from 1.0.0 to 1.3.0'),
        pr(13, 'fix(deps): update dependency lib to v3', 'app/renovate'),
        pr(14, 'Bump other from 1.0.0 to 1.1.0'),
      ],
    });
    expect((await deps(w.run, ['--file'])).code).toBe(0);
    const [combined, major] = w.filed;
    expect(combined).toContain('## Supersedes');
    expect(combined).toContain('- #11 `a` to 1.1.0');
    expect(combined).not.toMatch(/#1[234]/);
    expect(major).toContain('- #13 `lib` to 3');
  });

  test('a pull request from an account not in deps.bot_logins is never named or closed', async () => {
    project({a: '1.0.0'});
    const prs = [pr(11, 'Bump a from 1.0.0 to 1.1.0', 'someone'), pr(12, 'Bump a from 1.0.0 to 1.1.0', 'dependabot')];
    const w = world({prs, latest: {a: '1.1.0'}, base: [{a: '1.1.0'}]});
    await deps(w.run, ['--file']);
    expect(w.filed[0]).not.toContain('Supersedes');
    expect(JSON.parse((await deps(w.run)).out)).toEqual({closed: []});
    expect(w.closed).toEqual([]);
  });

  test('a bot pull request whose bump is on the base branch is closed with a pointer to the pull request that made it', async () => {
    project({});
    const w = world({prs: [pr(11, 'Bump a from 1.0.0 to 1.1.0')], base: [{a: '^1.2.0'}, {a: '^1.1.0'}, {a: '^1.0.0'}]});
    const {out, code} = await deps(w.run);
    expect(code).toBe(0);
    expect(JSON.parse(out).closed).toEqual([{pr: 11, name: 'a', version: '1.1.0', by: '#40'}]);
    expect(w.closed).toEqual(["gh pr close 11 --comment 'Superseded: main already has a at 1.1.0 or above, from #40.'"]);
  });

  test('a bot pull request whose bump is not yet on the base branch stays open', async () => {
    project({});
    const w = world({
      base: [{a: '^1.0.0', five: '5.3.0', tool: 'github:o/r'}],
      prs: [
        pr(11, 'Bump a from 1.0.0 to 1.1.0'),
        pr(12, 'Update dependency five to v5', 'renovate[bot]'),
        pr(13, 'Bump tool from 1.0.0 to 1.0.1'),
        pr(14, 'Bump absent from 1.0.0 to 1.0.1'),
        pr(15, 'Bump five from 4 to 5.0.0', 'app/dependabot', ['Dockerfile']),
        pr(16, 'Bump the npm group with 2 updates'),
      ],
    });
    expect((await deps(w.run, ['--close-superseded'])).out).toBe('Closed: none');
    expect(w.closed).toEqual([]);
  });

  test('a major bump stays open while the major ticket of its dependency is open', async () => {
    project({});
    const prs = [pr(11, 'Bump a from 1.0.0 to 2.0.0'), pr(12, 'Bump a from 2.0.0 to 2.0.1')];
    const w = world({prs, base: [{a: '2.1.0'}], tickets: ['Update a to major 3']});
    expect(JSON.parse((await deps(w.run)).out).closed.map((c: {pr: number}) => c.pr)).toEqual([12]);
  });

  test('a close the tracker refuses is named, and the exit is 1', async () => {
    project({});
    const w = world({prs: [pr(11, 'Bump a from 1.0.0 to 1.1.0')], base: [{a: '1.1.0'}]});
    const {err, code} = await deps(cmd => {
      if (cmd.startsWith('gh pr close')) throw new Error('no access');
      return w.run(cmd);
    });
    expect(code).toBe(1);
    expect(err).toContain('could not close #11: no access');
  });

  test('the approval table answers alone and report for close_superseded_bot_prs', () => {
    expect(approvalFor('close_superseded_bot_prs')).toBe('alone_and_report');
    expect(approvalFor('close_superseded_bot_prs', 'supervisor')).toBe('owner');
  });
});
