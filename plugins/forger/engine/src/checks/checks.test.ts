import {unreadGaps, unreadSources, type Gap} from './gaps';
import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {claudeHarness} from '../adapters';
import type {TicketFacts} from '../catalogue';
import {buildReport, checksToRun, CHECKS, formatReport, runChecks, ticketLookup, type CheckContext} from './checks';
import {formatSummary} from './ci';
import {MissingInputError} from './gaps';
import {project} from './workflows/test-project';
import type {LoadedPack} from '../packs';
import {UiInfrastructureError, type AccessibilityAuditor, type CommandRunner, type SpecProvider, type Tracker} from '../ports';
import type {Finding, Waiver} from './waivers';

const pack = (id: string, checks: string[]): LoadedPack => ({
  dir: `/p/${id}`,
  manifest: {id, version: '1.0.0', description: 'd', detect: [], files: [], opinions: [], checks, slots: []},
});
const lock = (...ids: string[]) => ({packs: ids.map(id => ({id, version: '1.0.0', files: []}))});
const finding: Finding = {file: 'a.md', line: 3, rule: 'non-ascii', opinion: 'base.ascii-punctuation', detail: 'U+2014'};
const waiver: Waiver = {opinion: 'base.ascii-punctuation', path: 'a.md', reason: 'quoted', approved_by: 'owner'};

const check = (id: string): (typeof CHECKS)[string] => {
  const found = CHECKS[id];
  if (!found) throw new Error(`no check named ${id}`);
  return found;
};

describe('checksToRun', () => {
  const available = [pack('base', ['docs']), pack('arch', ['arch', 'docs']), pack('idle', [])];
  const known = ['docs', 'arch'];
  test('follows the lock order and lists each check once', () => {
    expect(checksToRun(available, lock('arch', 'base'), known)).toEqual(['arch', 'docs']);
    expect(checksToRun(available, lock('base', 'arch'), known)).toEqual(['docs', 'arch']);
  });
  test('a pack with no checks adds none', () => expect(checksToRun(available, lock('idle'), known)).toEqual([]));
  test('only installed packs contribute', () => expect(checksToRun(available, lock('base'), known)).toEqual(['docs']));
  test('a locked pack that is unavailable is an error', () => expect(() => checksToRun(available, lock('gone'), known)).toThrow('gone'));
  test('a declared check forger cannot run is an error', () => expect(() => checksToRun(available, lock('arch'), ['docs'])).toThrow('arch'));
});

describe('buildReport', () => {
  test('no findings: passed and ok', () => {
    const r = buildReport([{check: 'docs', findings: []}], []);
    expect(r).toEqual({ok: true, gaps: [], waivers: [], staleWaivers: [], results: [{check: 'docs', opinions: [], status: 'passed', violations: [], waived: [], gaps: []}]});
  });
  test('an open violation fails the report', () => {
    const r = buildReport([{check: 'docs', findings: [finding]}], []);
    expect(r.ok).toBe(false);
    expect(r.results[0]?.status).toBe('failed');
  });
  test('a fully waived check is waived and the report is ok', () => {
    const r = buildReport([{check: 'docs', findings: [finding]}], [waiver]);
    expect(r.ok).toBe(true);
    expect(r.results[0]?.status).toBe('waived');
    expect(r.staleWaivers).toEqual([]);
  });
  test('waived plus open is still failed', () => {
    const r = buildReport([{check: 'docs', findings: [finding, {...finding, file: 'b.md'}]}], [waiver]);
    expect(r.results[0]).toMatchObject({status: 'failed'});
    expect(r.results[0]?.waived).toHaveLength(1);
  });
  test('a waiver matching nothing is reported stale without failing', () => {
    const r = buildReport([{check: 'docs', findings: []}], [waiver]);
    expect(r.ok).toBe(true);
    expect(r.staleWaivers).toEqual([waiver]);
  });
  test('each result names the installed opinions its check enforces', () => {
    const opinions = [{id: 'base.ascii', check: 'docs'}, {id: 'base.rule-only', check: null}, {id: 'arch.layers', check: 'arch'}, {id: 'base.personal', check: 'docs'}];
    const r = buildReport([{check: 'docs', findings: []}, {check: 'arch', findings: []}], [], opinions);
    expect(r.results.map(x => x.opinions)).toEqual([['base.ascii', 'base.personal'], ['arch.layers']]);
  });
  test('a waiver matching a finding in another check is not stale', () => {
    const r = buildReport([{check: 'docs', findings: []}, {check: 'arch', findings: [finding]}], [waiver]);
    expect(r.staleWaivers).toEqual([]);
  });
});

describe('formatReport', () => {
  test('lists violations, waivers and stale waivers', () => {
    const text = formatReport(buildReport([{check: 'docs', findings: [finding, {...finding, file: 'b.md'}]}], [waiver, {...waiver, path: 'zzz'}]));
    expect(text).toContain('docs: failed');
    expect(text).toContain('b.md:3: base.ascii-punctuation');
    expect(text).toContain('waived a.md:3');
    expect(text).toContain('approved by owner');
    expect(text).toContain('stale waiver: base.ascii-punctuation zzz');
  });
  test('says so when no pack declares a check', () => expect(formatReport(buildReport([], []))).toContain('no checks'));
});

describe('coverage gaps in the report', () => {
  const gap = (modality: 'MUST' | 'SHOULD' | 'MAY') => ({file: 'spec.toml', opinion: 'spec.x', modality, detail: 'no validator'});
  const status = (modality: 'MUST' | 'SHOULD' | 'MAY', waivers: Waiver[] = []) => buildReport([{check: 'spec', findings: [], gaps: [gap(modality)]}], waivers);

  test('a MUST gap fails the report and is listed apart from violations', () => {
    const r = status('MUST');
    expect(r.ok).toBe(false);
    expect(r.results[0]?.status).toBe('failed');
    expect(r.results[0]?.violations).toEqual([]);
    expect(r.gaps.map(g => g.severity)).toEqual(['fail']);
  });
  for (const m of ['SHOULD', 'MAY'] as const) {
    test(`a ${m} gap is unmeasured, not a pass and not a failure`, () => {
      const r = status(m);
      expect(r.ok).toBe(true);
      expect(r.results[0]?.status).toBe('unmeasured');
    });
  }
  test('a waived MUST gap no longer fails', () => {
    const r = status('MUST', [{opinion: 'spec.x', path: 'spec.toml', reason: 'r', approved_by: 'owner'}]);
    expect(r.ok).toBe(true);
    expect(r.results[0]?.status).toBe('waived');
  });
  test('a check without gaps reports an empty list', () => {
    expect(buildReport([{check: 'docs', findings: []}], []).results[0]?.gaps).toEqual([]);
  });
});

describe('buildReport with a spec gap', () => {
  test('a MUST gap fails; a SHOULD gap leaves the check unmeasured', () => {
    const must = {file: 'spec', opinion: 'spec.named-requirements-satisfied', modality: 'MUST' as const, detail: 'x'};
    expect(buildReport([{check: 'spec', findings: [], gaps: [must]}], []).results[0]?.status).toBe('failed');
    expect(buildReport([{check: 'spec', findings: [], gaps: [{...must, modality: 'SHOULD'}]}], []).results[0]?.status).toBe('unmeasured');
  });
});

describe('unread-language gaps in the report', () => {
  test('a result with only unread-language gaps is unmeasured, not passed', () => {
    const gaps = unreadGaps(unreadSources(['src/a.py'], () => false), 'architecture.dependency-rule');
    const r = buildReport([{check: 'arch', findings: [], gaps}], []);
    expect(r.ok).toBe(true);
    expect(r.results[0]?.status).toBe('unmeasured');
    expect(r.results[0]?.gaps.map(g => g.severity)).toEqual(['warn']);
  });
});

describe('the ticket a check reads', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  });
  function repo(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'forger-checks-'));
    dirs.push(root);
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(join(root, name, '..'), {recursive: true});
      writeFileSync(join(root, name), body);
    }
    return root;
  }
  /** A tracker of another kind than GitHub: the text and the facts come from it alone. */
  const elsewhere = (body: string, facts: TicketFacts): Tracker => ({text: () => body, ticketFacts: () => facts}) as unknown as Tracker;
  /** A runner with no GitHub: any gh command fails. */
  const noGithub =
    (answers: (cmd: string) => string): CommandRunner =>
    cmd => {
      if (cmd.startsWith('gh ')) throw new Error('no GitHub here');
      return answers(cmd);
    };
  const findings = (out: ReturnType<(typeof CHECKS)[string]>): {findings: Finding[]; gaps: Gap[]} => {
    if (out instanceof Promise) throw new Error('expected a synchronous check');
    return Array.isArray(out) ? {findings: out, gaps: []} : out;
  };

  test('the spec, guards and docs checks read a ticket from the configured tracker', () => {
    const provider: SpecProvider = {report: () => ({requirements: [{id: 'a', modality: 'MUST', state: 'satisfied'}]}), slice: () => null};
    const spec: CheckContext = {projectRoot: repo({}), run: noGithub(cmd => (cmd.startsWith('git branch') ? 'feat/issue-7' : '')), spec: provider, tracker: elsewhere('Satisfies: a', new Map())};
    expect(findings(check('spec')(spec))).toEqual({findings: [], gaps: []});
    expect(findings(check('spec')({...spec, tracker: undefined})).gaps.map(g => g.opinion)).toContain('spec.ticket-names-requirements');

    const baseline = '.forger/coverage-baseline.json';
    const guardsRun = noGithub(cmd => {
      if (cmd.startsWith('git merge-base')) return 'abc123';
      if (cmd.startsWith('git rev-parse')) return 'feat/issue-9';
      if (cmd.startsWith('git diff --name-status')) return `M\t${baseline}`;
      if (cmd === `git show 'abc123:${baseline}'`) return '{"line_coverage": 90}';
      return '';
    });
    const guards: CheckContext = {
      projectRoot: repo({'.forger/testing.json': JSON.stringify({coverage_baseline: baseline, test_paths: ['**/*.test.ts']}), [baseline]: '{"line_coverage": 80}'}),
      run: guardsRun,
      tracker: elsewhere(`## Decisions\n\n- owner: ${baseline} may drop\n`, new Map()),
    };
    expect(check('guards')(guards)).toEqual([]);
    expect(findings(check('guards')({...guards, tracker: undefined})).findings.map(f => f.file)).toEqual([baseline]);

    const catalogue = 'docs/06-failure-catalogue.md';
    const fixed = ['## Open', '', '| Failure | What it looks like | Issue |', '|---|---|---|', '', '## Fixed', '', '| Failure | What it looked like | Fixed by |', '|---|---|---|', '| A hang | hung | [#205](https://github.com/o/r/issues/205) - merged in [#9](https://github.com/o/r/pull/9) |', ''].join('\n');
    const docs: CheckContext = {
      projectRoot: repo({[catalogue]: fixed, '.forger/forger.lock.json': JSON.stringify({packs: [{id: 'docs', version: '1.0.0', files: []}]})}),
      run: noGithub(cmd => (cmd === 'git branch --show-current' ? 'main' : catalogue)),
      tracker: elsewhere('', new Map([[205, {closed: false, mergedPr: null}]])),
    };
    expect(findings(check('docs')(docs)).findings.map(f => f.rule)).toEqual(['catalogue-stale-status']);
    expect(findings(check('docs')({...docs, tracker: undefined})).findings).toEqual([]);
    expect(ticketLookup(undefined)).toBeUndefined();
  });
});

describe('warnings', () => {
  const warning = {file: 'bun.lock', line: 1, rule: 'lockfile-without-reason', opinion: 'safety.lockfile-change', detail: 'no reason'};

  test('a warning is printed and summarised and does not fail the check', () => {
    const report = buildReport([{check: 'safety', findings: [], warnings: [warning]}], []);
    expect([report.ok, report.results[0]?.status]).toEqual([true, 'passed']);
    expect(formatReport(report)).toContain('warning bun.lock:1: safety.lockfile-change');
    expect(formatSummary(report)).toContain('### Warnings');
  });

  test('a waived warning is listed as waived and its waiver is not stale', () => {
    const waiver = {opinion: 'safety.lockfile-change', path: 'bun.lock', reason: 'r', approved_by: 'owner'};
    const report = buildReport([{check: 'safety', findings: [], warnings: [warning]}], [waiver]);
    expect([report.results[0]?.warnings, report.results[0]?.waived.length, report.staleWaivers]).toEqual([undefined, 1, []]);
  });
});

describe('the accessibility audit in the umbrella check', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  });
  const pluginRoot = join(import.meta.dir, '../../..');
  function project(packs: string[], waivers: Waiver[] = []): string {
    const root = mkdtempSync(join(tmpdir(), 'forger-umbrella-'));
    dirs.push(root);
    mkdirSync(join(root, '.forger'));
    writeFileSync(join(root, '.forger', 'forger.lock.json'), JSON.stringify(lock(...packs)));
    writeFileSync(join(root, '.forger', 'ui.json'), JSON.stringify({paths: ['src/**'], start: 'serve', url: 'http://app.invalid', routes: ['/about']}));
    writeFileSync(join(root, '.forger', 'waivers.json'), JSON.stringify({waivers}));
    return root;
  }
  const git: CommandRunner = cmd => (cmd.startsWith('git merge-base') ? 'abc123' : '');
  function browser(audit: AccessibilityAuditor['audit'], ready: () => Promise<void> = async () => {}) {
    const calls: string[] = [];
    return {
      calls,
      ports: {
        server: {start: async () => void calls.push('start'), waitReady: ready, stop: async () => void calls.push('stop')},
        auditor: {audit, keyboard: async () => [], motion: async () => []},
      },
    };
  }
  const violating =
    (impact: 'serious' | 'minor'): AccessibilityAuditor['audit'] =>
    async pages =>
      pages.map(request => ({request, results: {violations: [{id: 'image-alt', impact, help: 'Images must have alternate text', nodes: [{target: ['img']}]}], incomplete: []}}));
  const umbrella = (root: string, b: ReturnType<typeof browser>) => runChecks(root, pluginRoot, git, undefined, undefined, undefined, b.ports);
  const a11y = (r: Awaited<ReturnType<typeof umbrella>>) => r.results.find(x => x.check === 'a11y')!;

  test('the umbrella check runs a11y when the ui pack is installed', async () => {
    const b = browser(violating('minor'));
    const r = await umbrella(project(['ui']), b);
    expect(r.results.map(x => x.check)).toEqual(['ui', 'a11y']);
    expect(a11y(r)).toMatchObject({status: 'passed', opinions: ['ui.a11y', 'ui.a11y-undecided', 'ui.reduced-motion', 'ui.keyboard']});
    expect(b.calls).toEqual(['start', 'stop']);
  });

  test('the umbrella check does not run a11y without the ui pack', async () => {
    const b = browser(violating('serious'));
    const r = await umbrella(project([]), b);
    expect(r.results).toEqual([]);
    expect(b.calls).toEqual([]);
  });

  test('a missing browser is a gap in the umbrella, not a failure', async () => {
    const b = browser(async () => {
      throw new UiInfrastructureError('playwright-missing', 'Playwright could not start a browser (no executable\nat a path\n); run `bunx playwright install chromium`');
    });
    const r = await umbrella(project(['ui']), b);
    expect(r.ok).toBe(true);
    expect(a11y(r).status).toBe('unmeasured');
    expect(a11y(r).gaps).toHaveLength(1);
    expect(a11y(r).gaps[0]).toMatchObject({opinion: 'ui.a11y', modality: 'SHOULD', severity: 'warn', file: '.forger/ui.json'});
    expect(a11y(r).gaps[0]?.detail).toContain('bunx playwright install chromium');
    expect(a11y(r).gaps[0]?.detail).not.toContain('\n');
  });

  test('an app that never answers is a gap that names the config to fix', async () => {
    const b = browser(violating('serious'), async () => {
      throw new UiInfrastructureError('app-not-ready', 'the app exited (code 1) before http://app.invalid answered:\nlong output');
    });
    const gap = a11y(await umbrella(project(['ui']), b)).gaps[0];
    expect(gap?.detail).toContain('before http://app.invalid answered');
    expect(gap?.detail).toContain('`start` and `url`');
    expect(gap?.detail).not.toContain('long output');
    expect(b.calls).toEqual(['start', 'stop']);
  });

  test('without browser ports the audit is a gap, never a pass', async () => {
    const r = await runChecks(project(['ui']), pluginRoot, git);
    expect(a11y(r).status).toBe('unmeasured');
  });

  test('an error that is not about the environment is not turned into a gap', async () => {
    const b = browser(async () => {
      throw new Error('axe crashed');
    });
    await expect(umbrella(project(['ui']), b)).rejects.toThrow('axe crashed');
  });

  test('a serious violation fails the umbrella with its route and rule', async () => {
    const r = await umbrella(project(['ui']), browser(violating('serious')));
    expect(r.ok).toBe(false);
    expect(a11y(r).status).toBe('failed');
    const text = formatReport(r);
    expect(text).toContain('/about:1: ui.a11y: image-alt');
    expect(text).toContain('390px, light');
    expect(text).toContain('1280px, dark');
  });

  test('a waiver for a route is not called stale when the audit did not run', async () => {
    const waived: Waiver = {opinion: 'ui.a11y', path: '/about', reason: 'r', approved_by: 'owner'};
    const unrun = browser(async () => {
      throw new UiInfrastructureError('axe-missing', 'axe-core is not installed');
    });
    expect((await umbrella(project(['ui'], [waived]), unrun)).staleWaivers).toEqual([]);
    expect((await umbrella(project(['ui'], [{...waived, path: '/gone'}]), browser(violating('serious')))).staleWaivers).toHaveLength(1);
  });
});

describe('the checks of the registry', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  });
  function project(files: Record<string, string> = {}): string {
    const root = mkdtempSync(join(tmpdir(), 'forger-registry-'));
    dirs.push(root);
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(join(root, name, '..'), {recursive: true});
      writeFileSync(join(root, name), body);
    }
    return root;
  }
  const run: CommandRunner = cmd => (cmd.startsWith('git merge-base') ? 'abc123' : '');
  const pluginRoot = join(import.meta.dir, '../../..');

  test.each([
    ['arch', '.forger/architecture.json'],
    ['safety', '.forger/safety.json'],
    ['delivery', '.forger/deliver.json'],
    ['journeys', '.forger/journeys.json'],
    ['tests', '.forger/testing.json'],
    ['coverage', '.forger/testing.json'],
    ['structure', '.forger/structure.json'],
    ['ui', '.forger/ui.json'],
  ])('%s with no config is an error naming %s, never a pass', async (id, config) => {
    await expect(Promise.resolve().then(() => check(id)({projectRoot: project(), run}))).rejects.toThrow(config);
  });

  test('a repository with nothing recorded passes the checks that have nothing to read', async () => {
    for (const id of ['decisions', 'guards', 'budgets', 'models', 'tracker', 'commands']) {
      const out = await check(id)({projectRoot: project(), run});
      expect(Array.isArray(out) ? out : out.findings).toEqual([]);
    }
  });

  test('the structure check returns its findings and gaps', async () => {
    const out = await check('structure')({projectRoot: project({'.forger/structure.json': '{}'}), run});
    expect(Array.isArray(out)).toBe(false);
    expect(out).toMatchObject({findings: [], gaps: expect.any(Array)});
  });

  test('the hooks check says a missing policy is a finding', async () => {
    const out = await check('hooks')({projectRoot: project(), run});
    expect(Array.isArray(out) ? out.map(f => f.rule) : []).toEqual(['policy-missing']);
  });

  test('the commands check compares the harness command files with the plugin when it knows both', async () => {
    const out = await check('commands')({projectRoot: project(), run, pluginRoot, harness: claudeHarness});
    expect(Array.isArray(out)).toBe(true);
  });

  test('the tracker check reports each failing line of a Jira tracker as a finding', async () => {
    const config = JSON.stringify({tracker: {kind: 'jira', jira: {site: 'https://example.invalid', project: 'ABC'}}});
    const out = await check('tracker')({projectRoot: project({'.forger/workloop.config.json': config}), run});
    expect(Array.isArray(out) ? out.map(f => f.opinion) : []).toContain('base.tracker-ready');
  });
});

describe('the ci check by its id', () => {
  test('reads the project it is given', async () => {
    const p = project({'.nvmrc': '20.11.1\n'});
    expect(await check('ci')({projectRoot: p.root, run: p.run})).toMatchObject({findings: []});
  });
});

describe('a check whose input report is not written yet', () => {
  const pluginRoot = join(import.meta.dir, '../../..');
  const testing = JSON.stringify({test_paths: ['**/*.test.*'], integration_paths: [], network_modules: [], runtime_calls: [], coverage_report: 'coverage/lcov.info', coverage_baseline: '.forger/coverage-baseline.json'});
  const root = () => project({'.forger/forger.lock.json': JSON.stringify({forger: '0.0.0', ...lock('testing')}), '.forger/testing.json': testing, 'a.ts': ''}).root;
  const git =
    (subject: string): CommandRunner =>
    cmd =>
      cmd.startsWith('git merge-base') ? 'abc123' : cmd.startsWith('git log') ? subject : cmd.startsWith('git diff') ? 'M\ta.ts' : '';

  test('stops the run with its own error, never a pass', async () => {
    await expect(runChecks(root(), pluginRoot, git('feat: a'))).rejects.toBeInstanceOf(MissingInputError);
  });

  test('beside a fault, the report fails and names the check that did not run', async () => {
    const dir = root();
    writeFileSync(join(dir, '.forger', 'waivers.json'), JSON.stringify({waivers: [{...waiver, opinion: 'testing.coverage-ratchet'}]}));
    const r = await runChecks(dir, pluginRoot, git('fix: a'));
    expect(r.staleWaivers).toEqual([]);
    expect(r.ok).toBe(false);
    expect(r.notRun?.map(n => n.check)).toEqual(['coverage']);
    expect(formatReport(r)).toContain('coverage: not run: Coverage report coverage/lcov.info not found');
  });
});
