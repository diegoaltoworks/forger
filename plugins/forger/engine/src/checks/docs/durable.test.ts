import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {runDocsCheck} from './docs-check';
import {checkDurablePage, checkRepeated, REPEATED_OPINION} from './durable';
import {README_OPINIONS} from './docs-readme';

const rules = (file: string, text: string) => checkDurablePage(file, text).map(f => f.rule);
const long = Array.from({length: 25}, (_, i) => `word${i}`).join(' ') + '.';

describe('check docs fails a count word before a noun in a numbered or reference page', () => {
  test('a numbered page', () => expect(rules('docs/02-the-loop.md', 'Three layers hold a worker.\n')).toEqual(['durable-count']));
  test('a reference page, under the readme transient opinion', () => {
    const f = checkDurablePage('docs/reference/safety.md', 'There are five signals here.\n');
    expect(f.map(x => [x.rule, x.opinion, x.line])).toEqual([['durable-count', README_OPINIONS.transient, 1]]);
  });
  test('a status outside the pages that own it', () => expect(rules('docs/getting-started.md'.replace('getting-started', '01-principles'), 'It is not yet proven by a run.\n')).toEqual(['durable-status']));
  test('the roadmap may state a status', () => expect(rules('docs/07-roadmap.md', 'Not yet proven by a run.\n')).toEqual([]));
  test('one, a code block and a table are not counts', () => {
    expect(rules('docs/02-the-loop.md', 'One layer.\n\n```\nthree layers\n```\n\n| three layers |\n')).toEqual([]);
  });
  test('a decision record, a plan and an entry page are not checked', () => {
    for (const f of ['docs/adr/0001-x.md', 'docs/plan-x.md', 'docs/getting-started.md']) expect(rules(f, 'Three layers.\n')).toEqual([]);
  });
});

describe('check docs passes a number that a command in the same sentence produces', () => {
  test('a command in backticks beside the count', () => {
    expect(rules('docs/reference/commands.md', '`forger --help` lists three commands.\n')).toEqual([]);
  });
});

describe('check docs fails a paragraph that two pages share', () => {
  const pages = [
    {file: 'docs/a.md', text: `# A\n\n${long}\n`},
    {file: 'docs/reference/b.md', text: `# B\n\n${long.toUpperCase()}\n`},
  ];
  test('reports the later page with the home of the paragraph', () => {
    const f = checkRepeated(pages);
    expect(f.map(x => [x.file, x.line, x.opinion])).toEqual([['docs/reference/b.md', 3, REPEATED_OPINION]]);
    expect(f[0]?.detail).toContain('docs/a.md:3');
  });
  test('a short paragraph, a repeat inside one page, and a plan are not findings', () => {
    expect(checkRepeated([{file: 'docs/a.md', text: 'Short text here.\n\nShort text here.\n'}, {file: 'docs/b.md', text: 'Short text here.\n'}])).toEqual([]);
    expect(checkRepeated([{file: 'docs/a.md', text: `${long}\n\n${long}\n`}])).toEqual([]);
    expect(checkRepeated([...pages.slice(0, 1), {file: 'docs/plan-x.md', text: pages[0]?.text ?? ''}])).toEqual([]);
  });
});

describe('check docs through the runner', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  });
  test('reads the pages of a project with the docs pack', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-durable-'));
    dirs.push(root);
    mkdirSync(join(root, 'docs/reference'), {recursive: true});
    writeFileSync(join(root, 'docs/02-x.md'), 'Three layers hold it.\n');
    writeFileSync(join(root, 'docs/reference/y.md'), `${long}\n`);
    writeFileSync(join(root, 'docs/z.md'), `${long}\n`);
    const files = 'docs/02-x.md\ndocs/reference/y.md\ndocs/z.md';
    const rulesOf = (packs: string[]) => runDocsCheck(root, () => files, packs).map(f => `${f.file}:${f.rule}`);
    expect(rulesOf(['docs'])).toEqual(['docs/02-x.md:durable-count', 'docs/z.md:repeated-paragraph']);
    expect(rulesOf([])).toEqual([]);
  });
});
