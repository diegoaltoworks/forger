import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join} from 'path';

import {CONTRACT_FOR_SLOT, CONTRACT_NAMES, NO_FACTS, contractForSlot, validateContract, type ContractFacts, type ContractName} from './contracts';
import type {Definition} from './types';

const facts: ContractFacts = {
  diffPaths: ['src/a.ts', 'src/a.test.ts', 'GLOSSARY.md'],
  criteria: [
    {id: 'c1', text: 'it works'},
    {id: 'c2', text: 'it is documented'},
  ],
  gateCommand: 'bun run check && bun test',
  fileExists: p => ['w/index.html', 'w/index.png', 'docs/progress/a.html', 'docs/progress/b.html', 'docs/progress/c.html', 'docs/progress/d.html', 'docs/screenshots/home.png', 'docs/screenshots/play.webm', 'docs/notes.md', 'src/total.ts', 'drafts.md'].includes(p),
  fileContains: (p, term) => p === 'GLOSSARY.md' && term === 'Slot',
  isTestFile: p => p.endsWith('.test.ts'),
};

interface Case {
  name: string;
  contract: ContractName;
  value: unknown;
  problems: string[];
}

const cases: Case[] = [
  {name: 'decisions good', contract: 'decisions', value: [{question: 'q', answer: 'a', source: 'owner', recommended: 'a'}], problems: []},
  {name: 'decisions explicit none', contract: 'decisions', value: {none: true}, problems: []},
  {name: 'decisions not an array', contract: 'decisions', value: 'x', problems: ['decisions must be an array']},
  {name: 'decisions empty', contract: 'decisions', value: [], problems: ['decisions is empty: give at least one entry, or {"none": true}']},
  {
    name: 'decisions every problem',
    contract: 'decisions',
    value: [{question: '', answer: '', source: 'guess'}],
    problems: ['decisions[0] has no question', 'decisions[0] has no answer', 'decisions[0] source must be "owner" or "default"'],
  },
  {
    name: 'decisions default differs from recommended',
    contract: 'decisions',
    value: [{question: 'q', answer: 'a', source: 'default', recommended: 'b'}],
    problems: ['decisions[0] is a default answer, so its answer must be the recommended one'],
  },
  {name: 'glossary good', contract: 'glossary_entries', value: [{term: 'Slot', file: 'GLOSSARY.md'}, {adr: 'ADR 1', file: 'src/a.ts'}], problems: []},
  {
    name: 'glossary problems',
    contract: 'glossary_entries',
    value: [{file: 'GLOSSARY.md'}, {term: 'Slot'}, {term: 'Slot', file: 'other.md'}, {term: 'Missing', file: 'GLOSSARY.md'}],
    problems: [
      'glossary_entries[0] names neither a term nor an adr',
      'glossary_entries[1] has no file',
      'glossary_entries[2] file other.md is not in the diff',
      'glossary_entries[3] term "Missing" does not appear in GLOSSARY.md',
    ],
  },
  {name: 'wireframe good', contract: 'wireframe', value: {html: 'w/index.html', png: 'w/index.png'}, problems: []},
  {name: 'wireframe not an object', contract: 'wireframe', value: [], problems: ['wireframe must be an object with html and png paths']},
  {
    name: 'wireframe problems',
    contract: 'wireframe',
    value: {html: 'w/missing.html', png: 'w/index.jpg'},
    problems: ['wireframe html w/missing.html does not exist', 'wireframe png w/index.jpg is not a .png file'],
  },
  {name: 'wireframe no paths', contract: 'wireframe', value: {}, problems: ['wireframe has no html path', 'wireframe has no png path']},
  {
    name: 'concepts good',
    contract: 'concepts',
    value: [
      {path: 'docs/progress/a.html', axis: 'watch vs play', pitch: 'a scene you watch'},
      {path: 'docs/progress/b.html', axis: 'watch vs play', pitch: 'a toy you play'},
    ],
    problems: [],
  },
  {name: 'concepts not a list', contract: 'concepts', value: {}, problems: ['concepts must be an array']},
  {
    name: 'concepts too few',
    contract: 'concepts',
    value: [{path: 'docs/progress/a.html', axis: 'tone', pitch: 'p'}],
    problems: ['concepts must hold two or three concepts, got 1'],
  },
  {
    name: 'concepts too many',
    contract: 'concepts',
    value: ['a', 'b', 'c', 'd'].map(n => ({path: `docs/progress/${n}.html`, axis: 'tone', pitch: 'p'})),
    problems: ['concepts must hold two or three concepts, got 4'],
  },
  {
    name: 'concepts problems',
    contract: 'concepts',
    value: [
      {axis: 'tone', pitch: 'p'},
      {path: 'docs/progress/a.png', axis: 'tone', pitch: 'p'},
      {path: 'docs/progress/missing.html', axis: 'tone', pitch: 'p'},
      {path: 'docs/progress/a.html', pitch: 'one\ntwo'},
      {path: 'docs/progress/a.html', axis: 'tone', pitch: 'p'},
    ],
    problems: [
      'concepts must hold two or three concepts, got 5',
      'concepts[0] has no path',
      'concepts[1] path docs/progress/a.png is not a .html file',
      'concepts[2] path docs/progress/missing.html does not exist',
      'concepts[3] names no axis',
      'concepts[3] pitch must be one line',
      'concepts[4] path docs/progress/a.html repeats an earlier concept',
    ],
  },
  {
    name: 'tests_written good with a waiver',
    contract: 'tests_written',
    value: [{criterion: 'c1', file: 'src/a.test.ts', test: 'works'}, {criterion: 'it is documented', waived: 'docs only'}],
    problems: [],
  },
  {
    name: 'tests_written problems',
    contract: 'tests_written',
    value: [{criterion: 'c9', file: 'src/a.ts', test: ''}, {criterion: 'c1', file: 'src/b.test.ts', test: 't'}],
    problems: [
      'tests_written[0] names criterion "c9", which the ticket does not have',
      'tests_written[0] file src/a.ts is not a test file',
      'tests_written[0] names no test',
      'tests_written[1] file src/b.test.ts is not in the diff',
      'criterion c2 has no test and no waiver: it is documented',
    ],
  },
  {name: 'tests_written no file', contract: 'tests_written', value: [{criterion: 'c1', test: 't'}, {criterion: 'c2', waived: 'x'}], problems: ['tests_written[0] has no file']},
  {name: 'diagnosis not an object', contract: 'diagnosis', value: 'x', problems: ['diagnosis must be an object']},
  {name: 'review finding with no file', contract: 'review_findings', value: [{severity: 'low', line: 1, summary: 's'}], problems: ['review_findings[0] has no file']},
  {name: 'glossary not an array', contract: 'glossary_entries', value: {}, problems: ['glossary_entries must be an array']},
  {name: 'tests_written not an array', contract: 'tests_written', value: 'x', problems: ['tests_written must be an array']},
  {name: 'retro not an array', contract: 'retro_proposals', value: {}, problems: ['retro_proposals must be an array']},
  {name: 'diagnosis good', contract: 'diagnosis', value: {command: 'bun test', exit: 1, excerpt: 'fail', hypothesis: 'h', result: 'confirmed'}, problems: []},
  {
    name: 'diagnosis problems',
    contract: 'diagnosis',
    value: {command: 'make', exit: 0, excerpt: ' ', hypothesis: '', result: 'maybe'},
    problems: [
      'diagnosis command "make" is not the red gate or a part of it',
      'diagnosis exit is 0: the reproduced command must fail',
      'diagnosis excerpt is empty',
      'diagnosis has no hypothesis',
      'diagnosis result must be "confirmed" or "refuted"',
    ],
  },
  {name: 'diagnosis bare', contract: 'diagnosis', value: {}, problems: ['diagnosis has no command', 'diagnosis exit must be an integer', 'diagnosis excerpt is empty', 'diagnosis has no hypothesis', 'diagnosis result must be "confirmed" or "refuted"']},
  {
    name: 'review good',
    contract: 'review_findings',
    value: [
      {severity: 'high', file: 'src/a.ts', line: 3, summary: 's', disposition: 'fixed'},
      {severity: 'medium', file: 'src/a.ts', line: 4, summary: 's', disposition: 'declined', reason: 'intended'},
      {severity: 'low', file: 'src/a.ts', line: 5, summary: 'nit'},
    ],
    problems: [],
  },
  {name: 'review none found', contract: 'review_findings', value: [], problems: []},
  {
    name: 'review problems',
    contract: 'review_findings',
    value: [
      {severity: 'urgent', file: 'src/z.ts', line: 0, summary: ''},
      {severity: 'medium', file: 'src/a.ts', line: 1, summary: 's', disposition: 'declined'},
      {severity: 'low', file: 'src/a.ts', line: 1, summary: 's', disposition: 'later'},
    ],
    problems: [
      'review_findings[0] severity must be one of low, medium, high, critical',
      'review_findings[0] file src/z.ts is not in the diff',
      'review_findings[0] line must be a positive integer',
      'review_findings[0] has no summary',
      'review_findings[0] is urgent and has no disposition',
      'review_findings[1] is declined without a reason',
      'review_findings[2] disposition must be "fixed" or "declined"',
    ],
  },
  {name: 'review not an array', contract: 'review_findings', value: {}, problems: ['review_findings must be an array']},
  {name: 'risk good', contract: 'risk_report', value: {beyond_diff: [{path: 'x', why: 'y'}], ran: [{command: 'c', exit: 0}]}, problems: []},
  {name: 'risk not an object', contract: 'risk_report', value: null, problems: ['risk_report must be an object']},
  {
    name: 'risk problems',
    contract: 'risk_report',
    value: {beyond_diff: [{path: '', why: ''}], ran: [{command: '', exit: 'ok'}]},
    problems: ['risk_report.beyond_diff[0] has no path', 'risk_report.beyond_diff[0] has no why', 'risk_report.ran[0] has no command', 'risk_report.ran[0] has no exit code'],
  },
  {name: 'risk missing lists', contract: 'risk_report', value: {}, problems: ['risk_report.beyond_diff must be an array', 'risk_report.ran must be an array']},
  {name: 'retro good', contract: 'retro_proposals', value: [{lesson: 'l', rung: 'check', target: 'a/b.ts'}], problems: []},
  {
    name: 'retro problems',
    contract: 'retro_proposals',
    value: [{lesson: '', rung: 'wish', target: ''}],
    problems: ['retro_proposals[0] has no lesson', 'retro_proposals[0] rung must be one of check, test, tool, doc', 'retro_proposals[0] names no target path'],
  },
  {name: 'entry not an object', contract: 'retro_proposals', value: ['x'], problems: ['retro_proposals[0] must be an object', 'retro_proposals[0] has no lesson', 'retro_proposals[0] rung must be one of check, test, tool, doc', 'retro_proposals[0] names no target path']},
];

const dims = (closer = 'a') => ['feel', 'readability', 'feedback', 'fidelity'].map(name => ({name, closer, reason: 'because'}));
const finding = (over: Record<string, unknown> = {}) => ({severity: 'high', dimension: 'feel', title: 'Make the hero a character', body: 'Give it a face.', evidence: 'docs/screenshots/home.png', ...over});

const critiqueCases: Case[] = [
  {name: 'critique good', contract: 'critique', value: {dimensions: dims(), findings: [finding(), finding({severity: 'medium', evidence: 'docs/screenshots/play.webm'}), finding({severity: 'low'})]}, problems: []},
  {name: 'critique with no findings', contract: 'critique', value: {dimensions: dims('neither'), findings: []}, problems: []},
  {name: 'critique of one version compares nothing', contract: 'critique', value: {dimensions: [], findings: [finding()]}, problems: []},
  {name: 'critique not an object', contract: 'critique', value: [], problems: ['critique must be an object with dimensions and findings']},
  {
    name: 'critique dimension problems',
    contract: 'critique',
    value: {dimensions: [{name: 'feel', closer: 'a', reason: 'r'}, {name: 'feel', closer: 'a', reason: 'r'}, {name: 'taste', closer: 'c', reason: ''}, {name: 'readability', reason: 'r'}], findings: []},
    problems: [
      'critique.dimensions[1] repeats the dimension feel',
      'critique.dimensions[2] name must be one of feel, readability, feedback, fidelity',
      'critique.dimensions[2] closer must be one of a, b, neither',
      'critique.dimensions[2] has no reason',
      'critique.dimensions[3] closer must be one of a, b, neither',
      'critique.dimensions has no feedback dimension',
      'critique.dimensions has no fidelity dimension',
    ],
  },
  {name: 'critique lists missing', contract: 'critique', value: {}, problems: ['critique.dimensions must be an array', 'critique.findings must be an array']},
  {
    name: 'critique finding problems',
    contract: 'critique',
    value: {
      dimensions: dims(),
      findings: [
        finding({severity: 'low'}),
        finding({severity: 'high', dimension: 'taste', title: 'a\nb', body: ' ', evidence: 'docs/notes.md'}),
        finding({severity: 'urgent', evidence: 'docs/screenshots/gone.png'}),
        finding({title: '', evidence: undefined}),
      ],
    },
    problems: [
      'critique.findings[1] is out of order: list findings most severe first',
      'critique.findings[1] dimension must be one of feel, readability, feedback, fidelity',
      'critique.findings[1] title must be one line',
      'critique.findings[1] has no body: phrase it as a proposed ticket',
      'critique.findings[1] evidence docs/notes.md is not an image or video',
      'critique.findings[2] severity must be one of high, medium, low',
      'critique.findings[2] evidence docs/screenshots/gone.png does not exist',
      'critique.findings[3] is out of order: list findings most severe first',
      'critique.findings[3] has no title',
      'critique.findings[3] cites no capture or screenshot',
    ],
  },
];
cases.push(...critiqueCases);

const triaged = (over: Record<string, unknown> = {}) => ({issue: 41, outcome: 'fix', confirmed: [{file: 'src/total.ts', line: 3}], drafts: 'drafts.md', reply: 'Thanks, the fault is confirmed.', ...over});

cases.push({name: 'decision view good', contract: 'decision_view', value: {table: 't', items: [{item: 1, severity: 'low', agreement: 'easy', recommendation: 'r', fact: 'f', link: 'l'}]}, problems: []}, {name: 'decision view not an object', contract: 'decision_view', value: 'x', problems: ['decision_view must be an object with items and a file or a table']});
cases.push({name: 'triage good', contract: 'triage', value: triaged(), problems: []}, {name: 'triage not an object', contract: 'triage', value: 'x', problems: ['triage must be an object with an issue, an outcome and a reply']});

describe('triage contract', () => {
  const check = (value: unknown) => validateContract('triage', value, facts);

  test('triage accepts a fix and each other outcome', () => {
    expect(check(triaged()).problems).toEqual([]);
    for (const outcome of ['already_fixed', 'not_a_defect', 'needs_more']) expect(check(triaged({outcome, confirmed: [], drafts: undefined})).problems).toEqual([]);
    expect(check(triaged({outcome: 'needs_more', confirmed: undefined, drafts: undefined})).problems).toEqual([]);
  });

  test('triage refuses a fix with no file confirmed in the code', () => {
    expect(check(triaged({confirmed: []})).problems).toEqual(['triage is a fix but confirms no file in the code']);
    expect(check(triaged({confirmed: undefined})).problems).toEqual(['triage.confirmed must be an array']);
    expect(check(triaged({confirmed: [{file: 'src/gone.ts', line: 0}]})).problems).toEqual(['triage.confirmed[0] file src/gone.ts does not exist', 'triage.confirmed[0] has no line']);
  });

  test('triage refuses a fix with no drafts file', () => {
    expect(check(triaged({drafts: undefined})).problems).toEqual(['triage is a fix but names no drafts file']);
    expect(check(triaged({drafts: 'gone.md'})).problems).toEqual(['triage drafts gone.md does not exist']);
  });

  test('triage refuses an outcome outside the four', () => {
    expect(check(triaged({outcome: 'wontfix'})).problems).toEqual(['triage outcome must be one of fix, already_fixed, not_a_defect, needs_more']);
  });

  test('triage refuses an empty reply', () => {
    expect(check(triaged({reply: '  '})).problems).toEqual(['triage has no reply draft']);
  });

  test('triage refuses a result with no issue number or that is not an object', () => {
    expect(check(triaged({issue: 0})).problems).toEqual(['triage has no issue number']);
    expect(check([]).problems).toEqual(['triage must be an object with an issue, an outcome and a reply']);
  });
});

describe('validateContract', () => {
  test.each(cases)('$name', ({contract, value, problems}) => {
    const r = validateContract(contract, value, facts);
    expect(r.problems).toEqual(problems);
    expect(r.ok).toBe(problems.length === 0);
  });

  test('every contract this module owns has a good and a bad case', () => {
    const owned = new Set(cases.map(c => c.contract));
    for (const c of CONTRACT_NAMES.filter(n => !['pr_body', 'rebase_clean', 'verdict'].includes(n))) expect(owned.has(c)).toBe(true);
  });

  test('a contract the loop validates is not passed here', () => {
    expect(validateContract('verdict', [], NO_FACTS).ok).toBe(false);
  });

  test('diagnosis without a configured gate checks no command', () => {
    const r = validateContract('diagnosis', {command: 'x', exit: 2, excerpt: 'e', hypothesis: 'h', result: 'refuted'}, {...facts, gateCommand: null});
    expect(r.ok).toBe(true);
  });
});

describe('the slot table', () => {
  test('agrees with the shipped definition', () => {
    const def = JSON.parse(readFileSync(join(import.meta.dir, '../../../pipeline/default.json'), 'utf-8')) as Definition;
    for (const stage of def.stages) for (const s of stage.slots) expect(CONTRACT_FOR_SLOT[s.slot]).toBe(s.contract as ContractName);
  });
});

describe('contractForSlot and NO_FACTS', () => {
  test('names the contract of a slot, and none for a slot without one', () => {
    expect(contractForSlot('review')).toBe('review_findings');
    expect(contractForSlot('nonsense')).toBeUndefined();
  });
  test('NO_FACTS vouches for nothing', () => {
    expect(NO_FACTS.fileExists('a.ts')).toBe(false);
    expect(NO_FACTS.fileContains('a.ts', 'x')).toBe(false);
    expect(NO_FACTS.isTestFile('a.test.ts')).toBe(false);
  });
});

describe('decision_view contract', () => {
  const item = (over: Record<string, unknown> = {}) => ({item: 1, severity: 'low', agreement: 'easy', recommendation: 'r', fact: 'f', link: 'l', ...over});
  const check = (value: unknown) => validateContract('decision_view', value, {...facts, fileExists: p => p === 'view.html'}).problems;

  test('accepts a file or a table', () => {
    expect(check({file: 'view.html', items: [item(), item({item: 2, agreement: 'thought', why: 'irreversible'})]})).toEqual([]);
    expect(check({table: 'text', items: [item()]})).toEqual([]);
  });

  test('refuses a view that does not hold every fact', () => {
    expect(check({items: []})).toEqual(['decision_view has neither a file nor a table', 'decision_view.items is empty']);
    expect(check({file: 'gone.svg', items: [item({agreement: 'thought'}), item({why: 'irreversible', link: ''})]})).toEqual([
      'decision_view file gone.svg does not exist',
      'decision_view.items[0] needs thought, so why must be one of sets_direction, irreversible, spends_money, widens_agent, evidence_both_ways',
      'decision_view.items[1] repeats item 1',
      'decision_view.items[1] names why it needs thought, so its agreement must be "thought"',
      'decision_view.items[1] has no link',
    ]);
  });
});
