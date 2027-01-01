import {describe, expect, test} from 'bun:test';

import {
  TestingConfigError,
  basisPoints,
  checkCoverage,
  checkFixHasTest,
  checkNoNetwork,
  isFixSubject,
  isForbiddenModule,
  nextBaseline,
  parseBaseline,
  parseLcov,
  parseTestingConfig,
  renderBaseline,
  checkFloor,
  excludedFiles,
  gapLines,
  measuredOf,
  parseLcovFiles,
  totalsOf,
  uncoveredUnder,
  type TestingConfig,
} from './testing';

const config: TestingConfig = {
  test_paths: ['**/*.test.ts', 'tests/**'],
  integration_paths: ['**/integration/**'],
  network_modules: ['http', 'https', 'child_process', 'axios'],
  runtime_calls: ['Bun.spawn', 'Bun.serve', 'fetch'],
  coverage_report: ['coverage/lcov.info'],
  coverage_baseline: '.forger/coverage-baseline.json',
  coverage_exclude: [],
};

describe('parseTestingConfig', () => {
  test('accepts the full shape', () => {
    expect(parseTestingConfig(JSON.stringify(config))).toEqual(config);
  });

  const bad: Array<[string, string, string]> = [
    ['not json', '{', 'is not valid JSON'],
    ['an array', '[]', 'must be an object'],
    ['missing test_paths', JSON.stringify({...config, test_paths: undefined}), '"test_paths"'],
    ['an empty glob', JSON.stringify({...config, network_modules: ['']}), '"network_modules"'],
    ['a numeric report', JSON.stringify({...config, coverage_report: 3}), '"coverage_report"'],
    ['a blank baseline', JSON.stringify({...config, coverage_baseline: ' '}), '"coverage_baseline"'],
  ];
  for (const [name, text, message] of bad) {
    test(`rejects ${name}`, () => {
      expect(() => parseTestingConfig(text)).toThrow(TestingConfigError);
      expect(() => parseTestingConfig(text)).toThrow(message);
    });
  }
});

describe('isFixSubject', () => {
  const rows: Array<[string, boolean]> = [
    ['fix: stop the loop', true],
    ['fix(engine): stop the loop', true],
    ['fix!: break the format', true],
    ['  fix: padded', true],
    ['feat: add a thing', false],
    ['fixture: tidy', false],
    ['prefix: nothing', false],
    ['feat: fix: inside', false],
  ];
  for (const [subject, expected] of rows) {
    test(`${subject} -> ${expected}`, () => expect(isFixSubject(subject)).toBe(expected));
  }
});

describe('checkFixHasTest', () => {
  test('passes a branch with no fix commit', () => {
    expect(checkFixHasTest(['feat: a'], ['src/a.ts'], config)).toEqual([]);
  });
  test('passes a fix that changes a test', () => {
    expect(checkFixHasTest(['feat: a', 'fix: b'], ['src/a.ts', 'src/a.test.ts'], config)).toEqual([]);
  });
  test('passes a fix that adds a test under a test directory', () => {
    expect(checkFixHasTest(['fix(x): b'], ['tests/case.ts'], config)).toEqual([]);
  });
  test('fails a fix with no test and quotes the commit', () => {
    const f = checkFixHasTest(['fix: b'], ['src/a.ts'], config)[0];
    if (!f) throw new Error('no finding');
    expect(f).toMatchObject({file: '.', rule: 'fix-without-test', opinion: 'testing.fix-with-test'});
    expect(f.detail).toContain('fix: b');
  });
  test('fails a fix that changes nothing', () => {
    expect(checkFixHasTest(['fix: b'], [], config)).toHaveLength(1);
  });
});

describe('isForbiddenModule', () => {
  const rows: Array<[string, boolean]> = [
    ['http', true],
    ['node:http', true],
    ['child_process', true],
    ['node:child_process', true],
    ['axios/lib/core', true],
    ['http-proxy', false],
    ['./http', false],
    ['fs', false],
  ];
  for (const [spec, expected] of rows) {
    test(`${spec} -> ${expected}`, () => expect(isForbiddenModule(spec, config.network_modules)).toBe(expected));
  }
});

describe('checkNoNetwork', () => {
  const file = (path: string, content: string) => ({path, content});
  // Built from a variable so this file's own source never matches the rule it tests.
  const from = (m: string) => `import x from '${m}';`;
  const bare = (m: string) => `import '${m}';`;
  const req = (m: string) => `const x = require('${m}');`;
  const dyn = (m: string) => `const x = await import('${m}');`;

  test('flags each import form with its line', () => {
    const content = [from('http'), bare('node:https'), req('child_process'), dyn('axios')].join('\n');
    const found = checkNoNetwork([file('src/a.test.ts', content)], config);
    expect(found.map(f => [f.line, f.rule])).toEqual([
      [1, 'http'],
      [2, 'https'],
      [3, 'child_process'],
      [4, 'axios'],
    ]);
    expect(found.every(f => f.opinion === 'testing.no-network' && f.file === 'src/a.test.ts')).toBe(true);
  });

  test('a unit test that calls the runtime\'s spawn is a finding', () => {
    const call = ['Bun', 'spawn'].join('.');
    const found = checkNoNetwork([file('a.test.ts', `const p = ${call}(['ls']);`)], config);
    expect(found.map(f => [f.line, f.rule])).toEqual([[1, 'Bun.spawn']]);
  });

  test('a unit test that calls the global fetch is a finding', () => {
    const found = checkNoNetwork([file('a.test.ts', `const r = await ${'fet' + 'ch'}('http://x');`)], config);
    expect(found.map(f => f.rule)).toEqual(['fetch']);
  });

  test('a method named like a runtime call, a comment and an integration test are not findings', () => {
    const f = 'fet' + 'ch';
    expect(checkNoNetwork([file('a.test.ts', `await client.${f}(1);\n// ${f}(x)\nconst myspawn = 1;`)], config)).toEqual([]);
    expect(checkNoNetwork([file('x/integration/a.test.ts', `${f}('u');`)], config)).toEqual([]);
  });

  test('a project that lists no runtime calls sees only the import rule', () => {
    const none = {...config, runtime_calls: []};
    expect(checkNoNetwork([file('a.test.ts', `${'fet' + 'ch'}('u');`)], none)).toEqual([]);
  });

  test('reports a module once per line', () => {
    expect(checkNoNetwork([file('a.test.ts', `${from('http')} ${from('node:http')}`)], config)).toHaveLength(1);
  });

  test('ignores files that are not tests', () => {
    expect(checkNoNetwork([file('src/a.ts', bare('http'))], config)).toEqual([]);
  });

  test('exempts integration tests', () => {
    expect(checkNoNetwork([file('src/integration/a.test.ts', bare('http'))], config)).toEqual([]);
  });

  test('passes tests that import only local and safe modules', () => {
    expect(checkNoNetwork([file('a.test.ts', `${from('./http')}\n${from('fs')}`)], config)).toEqual([]);
  });
});

describe('coverage', () => {
  const lcov = 'SF:a.ts\nLF:10\nLH:9\nend_of_record\nSF:b.ts\nLF:10\nLH:5\nend_of_record\n';

  test('parseLcov sums line totals across files', () => {
    expect(parseLcov(lcov)).toEqual({found: 20, hit: 14});
  });
  test('parseLcov rejects a report with no lines', () => {
    expect(() => parseLcov('TN:\n')).toThrow('no instrumented lines');
  });

  const bp: Array<[number, number, number]> = [
    [14, 20, 7000],
    [2, 3, 6666],
    [1, 1, 10000],
    [0, 5, 0],
  ];
  for (const [hit, found, expected] of bp) {
    test(`basisPoints ${hit}/${found} rounds down to ${expected}`, () => expect(basisPoints({hit, found})).toBe(expected));
  }

  test('parseBaseline reads the percentage', () => {
    expect(parseBaseline('{"line_coverage": 87.31}', 'b.json')).toEqual({line_coverage: 87.31});
  });
  for (const text of ['{', '{}', '{"line_coverage":"9"}', '{"line_coverage":101}', '{"line_coverage":-1}']) {
    test(`parseBaseline rejects ${text}`, () => expect(() => parseBaseline(text, 'b.json')).toThrow('check coverage --update'));
  }

  test('renderBaseline writes the percentage with two decimals at most', () => {
    expect(JSON.parse(renderBaseline({lines: 8731, functions: null}))).toEqual({line_coverage: 87.31});
    expect(renderBaseline({lines: 8731, functions: null}).endsWith('\n')).toBe(true);
  });

  const rows: Array<[string, number, number | null, string[]]> = [
    ['equal passes', 8731, 87.31, []],
    ['higher passes', 9000, 87.31, []],
    ['lower fails', 8730, 87.31, ['coverage-dropped']],
    ['no baseline fails', 9000, null, ['no-baseline']],
  ];
  for (const [name, current, base, rules] of rows) {
    test(`checkCoverage ${name}`, () => {
      const found = checkCoverage({lines: current, functions: null}, base === null ? null : {line_coverage: base}, 'b.json');
      expect(found.map(f => f.rule)).toEqual(rules);
      expect(found.every(f => f.opinion === 'testing.coverage-ratchet' && f.file === 'b.json')).toBe(true);
    });
  }

  test('a drop reports both numbers', () => {
    expect(checkCoverage({lines: 8000, functions: null}, {line_coverage: 87.31}, 'b.json')[0]?.detail).toContain('80.00%');
    expect(checkCoverage({lines: 8000, functions: null}, {line_coverage: 87.31}, 'b.json')[0]?.detail).toContain('87.31%');
  });

  const next: Array<[string, number, number | null, number | null]> = [
    ['creates when absent', 8000, null, 8000],
    ['raises when higher', 9000, 87.31, 9000],
    ['never lowers', 8000, 87.31, null],
    ['leaves an equal baseline', 8731, 87.31, null],
  ];
  for (const [name, current, base, expected] of next) {
    test(`nextBaseline ${name}`, () => expect(nextBaseline({lines: current, functions: null}, base === null ? null : {line_coverage: base})?.lines ?? null).toBe(expected));
  }
});

describe('coverage by file and function', () => {
  const root = '/repo';
  const report = [
    'SF:src/a.ts', 'FNF:4', 'FNH:2', 'LF:10', 'LH:8', 'end_of_record',
    'SF:src/ports/p.ts', 'FNF:2', 'FNH:2', 'LF:5', 'LH:5', 'end_of_record',
    'SF:../../../../tmp/forger-guard-x/guard.mjs', 'FNF:9', 'FNH:0', 'LF:30', 'LH:0', 'end_of_record',
    '',
  ].join('\n');
  const files = () => parseLcovFiles(report, root, root);

  test('coverage ignores a report entry outside the repository', () => {
    expect(files().map(f => f.path)).toEqual(['src/a.ts', 'src/ports/p.ts']);
    expect(totalsOf(files()).lines).toEqual({found: 15, hit: 13});
  });

  test('function coverage is held by the same ratchet as line coverage', () => {
    const m = measuredOf(totalsOf(files()));
    expect(m.functions).toBe(6666);
    const base = {line_coverage: 80, function_coverage: 70};
    expect(checkCoverage(m, base, 'b.json').map(f => f.rule)).toEqual(['function-coverage-dropped']);
    expect(checkCoverage(m, {line_coverage: 80, function_coverage: 66.66}, 'b.json')).toEqual([]);
    expect(checkCoverage(m, {line_coverage: 80}, 'b.json')).toEqual([]);
    expect(nextBaseline(m, {line_coverage: 80})).toEqual({lines: 8666, functions: 6666});
    expect(nextBaseline(m, {line_coverage: 90, function_coverage: 80})).toBeNull();
    expect(nextBaseline({lines: 10000, functions: 10000}, {line_coverage: 90, function_coverage: 80})).toEqual({lines: 10000, functions: 10000});
    expect(JSON.parse(renderBaseline({lines: 8666, functions: 6666}))).toEqual({line_coverage: 86.66, function_coverage: 66.66});
    expect(parseBaseline('{"line_coverage":1,"function_coverage":2}', 'b.json')).toEqual({line_coverage: 1, function_coverage: 2});
    expect(() => parseBaseline('{"line_coverage":1,"function_coverage":200}', 'b.json')).toThrow('function_coverage');
  });

  test('a file below the coverage floor fails the check and is named', () => {
    const cfg = {...config, coverage_floor: {lines: 90, functions: 90}};
    const found = checkFloor(files(), cfg);
    expect(found.map(f => f.file)).toEqual(['src/a.ts']);
    expect(found[0]?.detail).toContain('lines 8/10');
    expect(found[0]?.detail).toContain('functions 2/4');
    expect(checkFloor(files(), config)).toEqual([]);
    const excluded = {...cfg, coverage_exclude: [{path: 'src/a.ts', reason: 'entry point'}]};
    expect(checkFloor(files(), excluded)).toEqual([]);
    expect(excludedFiles(files(), excluded)).toEqual([{path: 'src/a.ts', reason: 'entry point'}]);
  });

  test('a coverage exclusion with no reason is an error', () => {
    const raw = (e: unknown) => JSON.stringify({...config, coverage_exclude: e});
    expect(() => parseTestingConfig(raw([{path: 'src/a.ts'}]))).toThrow('needs a reason');
    expect(() => parseTestingConfig(raw([{path: 'src/a.ts', reason: ' '}]))).toThrow('needs a reason');
    expect(() => parseTestingConfig(raw([{reason: 'x'}]))).toThrow('needs a path');
    expect(() => parseTestingConfig(raw('x'))).toThrow('coverage_exclude');
    expect(parseTestingConfig(raw([{path: 'src/a.ts', reason: 'entry point'}])).coverage_exclude).toEqual([{path: 'src/a.ts', reason: 'entry point'}]);
  });

  test('the floor must be percentages for lines and functions', () => {
    const raw = (f: unknown) => JSON.stringify({...config, coverage_floor: f});
    expect(() => parseTestingConfig(raw({lines: 90}))).toThrow('coverage_floor.functions');
    expect(() => parseTestingConfig(raw(5))).toThrow('coverage_floor');
    expect(parseTestingConfig(raw({lines: 90, functions: 80})).coverage_floor).toEqual({lines: 90, functions: 80});
  });

  test('uncovered counts missed lines and uncalled functions under a path', () => {
    expect(uncoveredUnder(files(), 'src')).toBe(4);
    expect(uncoveredUnder(files(), 'src/ports')).toBe(0);
    expect(uncoveredUnder(files(), 'src/ports/')).toBe(0);
    expect(uncoveredUnder(files(), 'srcx')).toBe(0);
  });

  test('gap lines list each file below full coverage', () => {
    expect(gapLines(files())).toEqual(['src/a.ts: lines 8/10, functions 2/4']);
  });

  test('gap lines put the file with most uncovered first and break a tie by path', () => {
    const cov = (path: string, lines: number, functions: number) => ({path, lines: {found: 10, hit: 10 - lines}, functions: {found: 10, hit: 10 - functions}});
    const out = gapLines([cov('b.ts', 1, 0), cov('c.ts', 5, 0), cov('a.ts', 1, 0), cov('d.ts', 0, 0)]);
    expect(out.map(l => l.split(':')[0])).toEqual(['c.ts', 'a.ts', 'b.ts']);
  });
});
