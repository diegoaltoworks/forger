import {describe, expect, test} from 'bun:test';
import {mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {loadConfig} from '../config';
import {buildReport} from './checks';
import {compareToBaseline, gate, main, sarifFindings} from './semgrep';
import {formatSummary, gatesDrift, unwaitedMerges, WORKFLOW_PATH, workflowRuns} from './ci';
import type {Finding, Waiver} from './waivers';

const REPO = join(import.meta.dir, '../../../../..');
const PLUGIN = join(import.meta.dir, '../../..');

const opinions = [
  {id: 'base.ascii-punctuation', check: 'docs'},
  {id: 'base.nothing-personal', check: 'docs'},
  {id: 'arch.layers', check: 'arch'},
];
const finding: Finding = {file: 'a.md', line: 3, rule: 'non-ascii', opinion: 'base.ascii-punctuation', detail: 'U+2014'};
const waiver: Waiver = {opinion: 'base.ascii-punctuation', path: 'a.md', reason: 'quoted | verbatim', approved_by: 'owner'};

describe('formatSummary', () => {
  const cases: Array<{name: string; findings: Array<{check: string; findings: Finding[]}>; waivers: Waiver[]; head: string; rows: string[]; extra: string[]}> = [
    {
      name: 'all pass',
      findings: [{check: 'docs', findings: []}, {check: 'arch', findings: []}],
      waivers: [],
      head: '## forger check: passed',
      rows: ['| docs | `base.ascii-punctuation`, `base.nothing-personal` | passed | 0 | 0 |', '| arch | `arch.layers` | passed | 0 | 0 |'],
      extra: ['### Waivers in force', 'None.'],
    },
    {
      name: 'one failure',
      findings: [{check: 'docs', findings: [finding]}, {check: 'arch', findings: []}],
      waivers: [],
      head: '## forger check: failed',
      rows: ['| docs | `base.ascii-punctuation`, `base.nothing-personal` | **failed** | 1 | 0 |', '| arch | `arch.layers` | passed | 0 | 0 |'],
      extra: ['### Open findings', '- `a.md:3` base.ascii-punctuation: U+2014'],
    },
    {
      name: 'one waived',
      findings: [{check: 'docs', findings: [finding]}, {check: 'arch', findings: []}],
      waivers: [waiver],
      head: '## forger check: passed',
      rows: ['| docs | `base.ascii-punctuation`, `base.nothing-personal` | waived | 0 | 1 |', '| arch | `arch.layers` | passed | 0 | 0 |'],
      extra: ['| `base.ascii-punctuation` | `a.md` | quoted \\| verbatim | owner |'],
    },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const text = formatSummary(buildReport(c.findings, c.waivers, opinions));
      const lines = text.split('\n');
      expect(lines[0]).toBe(c.head);
      for (const row of [...c.rows, ...c.extra]) expect(lines).toContain(row);
    });
  }

  test('a waiver that matches nothing is marked stale', () => {
    const text = formatSummary(buildReport([{check: 'docs', findings: []}], [waiver], opinions));
    expect(text).toContain('`base.ascii-punctuation` (stale)');
  });

  test('warnings and open coverage gaps are listed, and a waived gap is not', () => {
    const warning = {file: 'bun.lock', line: 1, rule: 'lockfile-without-reason', opinion: 'safety.lockfile-change', detail: 'no | reason'};
    const gaps = [
      {file: 'a.go', opinion: 'arch.layers', modality: 'SHOULD' as const, detail: 'imports are not read'},
      {file: 'b.py', opinion: 'arch.layers', modality: 'SHOULD' as const, detail: 'waived one'},
    ];
    const gapWaiver: Waiver = {opinion: 'arch.layers', path: 'b.py', reason: 'r', approved_by: 'owner'};
    const text = formatSummary(buildReport([{check: 'arch', findings: [], warnings: [warning], gaps}], [gapWaiver], opinions));
    expect(text).toContain('### Warnings\n\n- `bun.lock:1` safety.lockfile-change: no \\| reason');
    expect(text).toContain('- `a.go` arch.layers (SHOULD, warn): imports are not read');
    expect(text).not.toContain('b.py` arch.layers (SHOULD');
  });

  test('no checks declared', () => {
    expect(formatSummary(buildReport([], []))).toContain('No checks declared');
  });

  test('a check with no installed opinion shows a dash', () => {
    expect(formatSummary(buildReport([{check: 'safety', findings: []}], []))).toContain('| safety | - | passed | 0 | 0 |');
  });
});

describe('workflowRuns', () => {
  test('reads single-line run steps, quoted or not, and skips block scalars and comments', () => {
    const yaml = [
      'steps:',
      '  - run: bun test',
      '  - name: x',
      "    run: 'echo ''hi'''",
      '    run: "a \\"b\\""',
      '    run: |',
      '      multi',
      '    run: make  # trailing',
    ].join('\n');
    expect(workflowRuns(yaml)).toEqual(['bun test', "echo 'hi'", 'a "b"', 'make']);
  });
});

describe('gatesDrift', () => {
  const yaml = '  - run: make check\n';
  test('null when a step runs the gates verbatim', () => expect(gatesDrift(yaml, 'make check')).toBeNull());
  test('reports a drifted step', () => expect(gatesDrift(yaml, 'make check && make lint')).toContain('verbatim'));
  test('reports missing gates', () => expect(gatesDrift(yaml, '')).toContain('no gates'));

  test("this repo's workflow runs exactly the configured gates", () => {
    const gates = loadConfig(REPO).gates;
    expect(gatesDrift(readFileSync(join(REPO, WORKFLOW_PATH), 'utf-8'), gates)).toBeNull();
  });
});

describe('the workflows', () => {
  const dir = join(REPO, '.github/workflows');
  const names = readdirSync(dir).filter(n => n.endsWith('.yml'));

  test('every action in the workflows is pinned by a commit', () => {
    const loose = names.flatMap(n =>
      readFileSync(join(dir, n), 'utf-8')
        .split('\n')
        .map((l, i) => ({n, line: i + 1, ref: l.match(/^\s*-?\s*uses:\s*(\S+)/)?.[1]}))
        .filter(u => u.ref && !u.ref.startsWith('./') && !/@[0-9a-f]{40}$/.test(u.ref))
        .map(u => `${u.n}:${u.line} ${u.ref}`),
    );
    expect(names.length).toBeGreaterThan(0);
    expect(loose).toEqual([]);
  });

  test('ci lints the workflows and scans the pull request for secrets', () => {
    const yaml = readFileSync(join(dir, 'ci.yml'), 'utf-8');
    const job = yaml.split(/^ {2}(?=[\w-]+:\n)/m).find(j => /^[\w-]+:\n {4}runs-on/.test(j) && j.includes('gitleaks')) ?? '';
    expect(job).not.toBe('');
    for (const tool of ['gitleaks', 'actionlint', 'zizmor']) {
      expect(job).toMatch(new RegExp(`${tool.toUpperCase()}_VERSION: \\d+\\.\\d+\\.\\d+`));
      expect(job).toMatch(new RegExp(`${tool.toUpperCase()}_SHA256: [0-9a-f]{64}`));
    }
    expect(job).toContain('actionlint" .github/workflows/*.yml');
    expect(job).toContain('zizmor" --offline .github/workflows');
    expect(job).toContain('$BASE_SHA..$HEAD_SHA');
    expect(job).not.toContain('continue-on-error');
  });

  test('ci runs static analysis with a pinned version and a baseline', () => {
    const yaml = readFileSync(join(dir, 'ci.yml'), 'utf-8');
    const job = yaml.split(/^ {2}(?=[\w-]+:\n)/m).find(j => /^[\w-]+:\n {4}runs-on/.test(j) && j.includes('semgrep scan')) ?? '';
    expect(job).not.toBe('');
    expect(job).toMatch(/SEMGREP_VERSION: \d+\.\d+\.\d+/);
    expect(job).toContain('--sarif');
    expect(job).toContain('upload-artifact');
    expect(job).toContain('p/github-actions');
    expect(job).toContain('semgrep-baseline.json');
    expect(job).not.toContain('continue-on-error');
    expect(job).not.toContain('--exclude-rule');
    const baseline = JSON.parse(readFileSync(join(REPO, '.forger/semgrep-baseline.json'), 'utf-8')) as {accepted: Array<{rule: string; file: string; reason: string}>};
    for (const a of baseline.accepted) {
      expect(a.rule).not.toBe('');
      expect(a.reason).not.toBe('');
      expect(statSync(join(REPO, a.file)).isFile()).toBe(true);
    }
  });

  test('a finding outside the baseline is fresh and an unmatched entry is stale', () => {
    const f = [{rule: 'r1', file: 'a.ts', line: 3}, {rule: 'r2', file: 'b.ts', line: 1}];
    const {fresh, stale} = compareToBaseline(f, [{rule: 'r1', file: 'a.ts', reason: 'x'}, {rule: 'r9', file: 'c.ts', reason: 'y'}]);
    expect(fresh).toEqual(f.slice(1));
    expect(stale.map(s => s.rule)).toEqual(['r9']);
  });

  test('gate fails on a finding outside the baseline and passes on a listed one', () => {
    const d = mkdtempSync(join(tmpdir(), 'sg-'));
    const sarif = {runs: [{results: [{ruleId: 'r', locations: [{physicalLocation: {artifactLocation: {uri: 'a.ts'}, region: {startLine: 2}}}]}]}]};
    writeFileSync(join(d, 's.json'), JSON.stringify(sarif));
    writeFileSync(join(d, 'none.json'), JSON.stringify({accepted: []}));
    writeFileSync(join(d, 'ok.json'), JSON.stringify({accepted: [{rule: 'r', file: 'a.ts', reason: 'x'}]}));
    expect(gate(join(d, 's.json'), join(d, 'none.json')).code).toBe(1);
    expect(gate(join(d, 's.json'), join(d, 'ok.json'))).toEqual({code: 0, lines: []});
  });

  test('main prints the gate lines and returns its code', () => {
    const d = mkdtempSync(join(tmpdir(), 'sg-'));
    const sarif = {runs: [{results: [{ruleId: 'r', locations: [{physicalLocation: {artifactLocation: {uri: 'a.ts'}, region: {startLine: 2}}}]}]}]};
    writeFileSync(join(d, 's.json'), JSON.stringify(sarif));
    writeFileSync(join(d, 'none.json'), JSON.stringify({accepted: []}));
    const printed: string[] = [];
    expect(main([join(d, 's.json'), join(d, 'none.json')], l => printed.push(l))).toBe(1);
    expect(printed[0]).toBe('a.ts:2 r');
  });

  test('gate names a baseline entry that matches no finding', () => {
    const d = mkdtempSync(join(tmpdir(), 'sg-'));
    writeFileSync(join(d, 's.json'), JSON.stringify({runs: []}));
    writeFileSync(join(d, 'b.json'), JSON.stringify({accepted: [{rule: 'r', file: 'a.ts', reason: 'x'}]}));
    expect(gate(join(d, 's.json'), join(d, 'b.json'))).toEqual({code: 0, lines: ['stale baseline entry: r in a.ts']});
  });

  test('sarifFindings reads rule, file and line', () => {
    const sarif = {runs: [{results: [{ruleId: 'r', locations: [{physicalLocation: {artifactLocation: {uri: 'a.ts'}, region: {startLine: 7}}}]}]}]};
    expect(sarifFindings(sarif)).toEqual([{rule: 'r', file: 'a.ts', line: 7}]);
  });

  test('ci and the release job keep the credentials policy', () => {
    const ci = readFileSync(join(dir, 'ci.yml'), 'utf-8');
    expect(ci.match(/persist-credentials: false/g)?.length).toBeGreaterThanOrEqual(3);
    expect(ci).not.toMatch(/npm install playwright\s*$/m);
    expect(ci).toMatch(/npm install playwright@\d+\.\d+\.\d+/);
  });
});

describe('the release workflow', () => {
  const yaml = readFileSync(join(REPO, '.github/workflows/release.yml'), 'utf-8');
  const config = loadConfig(REPO);

  test('the release workflow runs only on the base branch and only when a version file changed', () => {
    expect(yaml).toContain(`    branches: [${config.base_branch}]`);
    const paths = (yaml.match(/^ {4}paths:\n((?: {6}- .+\n)+)/m)?.[1] ?? '').split('\n').filter(Boolean).map(l => l.replace(/^ +- /, ''));
    expect(paths.sort()).toEqual((config.release?.files ?? []).map(f => f.path).sort());
    expect(yaml).not.toContain('pull_request');
  });

  test('the release workflow asks for write permission on the contents and no other', () => {
    const grants = yaml.split('\n').filter(l => /^\s+(contents|actions|checks|deployments|id-token|issues|packages|pages|pull-requests|statuses):\s/.test(l)).map(l => l.trim());
    expect(grants).toEqual(['contents: write']);
    expect(yaml).toMatch(/^permissions:\n {2}contents: write\n/m);
    expect(readFileSync(join(REPO, WORKFLOW_PATH), 'utf-8')).toMatch(/^permissions:\n {2}contents: read\n/m);
  });

  test('the release workflow makes no commit and pushes to no branch', () => {
    expect(yaml).not.toMatch(/git (commit|push)/);
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.md') ? [p] : [];
  });
}

describe('unwaitedMerges', () => {
  test('a merge before any wait is flagged', () => {
    expect(unwaitedMerges('git push\ngh pr merge --squash')).toEqual([2]);
  });
  test('a merge after gh pr checks --watch is fine', () => {
    expect(unwaitedMerges('gh pr checks 3 --watch\ngh pr merge --squash')).toEqual([]);
  });
  test('gh pr checks without --watch does not count as waiting', () => {
    expect(unwaitedMerges('gh pr checks 3\ngh pr merge --squash')).toEqual([2]);
  });
  test('no shipped command, template or pack merges a PR without waiting for its checks', () => {
    const offenders = ['commands', 'templates', 'packs']
      .flatMap(d => files(join(PLUGIN, d)))
      .flatMap(f => unwaitedMerges(readFileSync(f, 'utf-8')).map(line => `${f}:${line}`));
    expect(offenders).toEqual([]);
  });
});
