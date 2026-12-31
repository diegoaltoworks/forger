import {describe, expect, spyOn, test} from 'bun:test';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

import {ensureClosesLine, validatePrBody} from './pr-body';
import {writingWarnings} from '../checks';
import {COMMANDS, type CommandContext} from '../cli';

describe('validatePrBody', () => {
  const expect_ = {issue: 149, sections: ['Design to review']};
  const good = 'What and why.\n\n## Design to review\n\n- a thing\n\nCloses #149\n';

  test('a body with the closing line and the sections passes', () => {
    expect(validatePrBody(good, expect_)).toEqual({ok: true, problems: [], warnings: []});
  });

  test('a skill body without the closing line fails', () => {
    const r = validatePrBody('Summary\n\n## Design to review\n', expect_);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(['the body does not carry "Closes #149" on its own line']);
  });

  test('a different issue number does not satisfy the check', () => {
    expect(validatePrBody('Closes #1490\n## Design to review', expect_).ok).toBe(false);
  });

  test('a missing section is named', () => {
    const r = validatePrBody('Closes #149', expect_);
    expect(r.problems).toEqual(['the body has no "Design to review" section heading']);
  });

  test('a section title in prose is not a heading', () => {
    expect(validatePrBody('Closes #149\nDesign to review is below', expect_).ok).toBe(false);
  });

  test('an empty body fails; no issue and no sections expects nothing else', () => {
    expect(validatePrBody('', {issue: null, sections: []}).ok).toBe(false);
    expect(validatePrBody('text', {issue: null, sections: []}).ok).toBe(true);
  });
});

describe('ensureClosesLine', () => {
  test('appends the line when missing and leaves a complete body alone', () => {
    const out = ensureClosesLine('Summary  \n', 7);
    expect(validatePrBody(out, {issue: 7, sections: []}).ok).toBe(true);
    expect(ensureClosesLine(out, 7)).toBe(out);
  });

  test('without an issue the body is unchanged', () => {
    expect(ensureClosesLine('x', null)).toBe('x');
  });
});

const FORTY_WORDS = `${Array.from({length: 40}, () => 'word').join(' ')}.`;
const plugin = resolve(import.meta.dir, '../../..');

function runPrBody(body: string): {status: number; warnings: string[]} {
  const dir = mkdtempSync(join(tmpdir(), 'forger-pr-body-'));
  const out: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((line: string) => void out.push(line));
  try {
    const file = join(dir, 'body.md');
    writeFileSync(file, body);
    process.exitCode = 0;
    void COMMANDS.find(c => c.name === 'pr-body')!.run({values: {file, issue: '7', json: true}} as unknown as CommandContext);
    return {status: Number(process.exitCode), warnings: (JSON.parse(out.join('')) as {warnings: string[]}).warnings};
  } finally {
    process.exitCode = 0;
    log.mockRestore();
    rmSync(dir, {recursive: true, force: true});
  }
}

describe('writing warnings on a pull request body', () => {
  test('a body that starts with a placeholder warns and exits 0', () => {
    const r = runPrBody('Closes #7\n\n<what is true after the merge>\n');
    expect(r.status).toBe(0);
    expect(r.warnings).toEqual(['the first line is a placeholder; start with the answer: "<what is true after the merge>"']);
  });

  test('a body with a 40-word sentence warns and exits 0', () => {
    const r = runPrBody(`Closes #7\n\n${FORTY_WORDS}\n`);
    expect(r.status).toBe(0);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toStartWith('line 3: a sentence of 40 words (limit 25)');
  });

  test('a heading on the first line warns, after the closing reference and comments', () => {
    const [warning] = writingWarnings('<!-- note -->\nCloses #7\n\n## Summary\n');
    expect(warning).toBe('the first line is a heading; start with the answer: "## Summary"');
  });

  test('the answer line is judged after a closing reference with no number yet', () => {
    expect(writingWarnings('Closes #<n>\n\n<the answer>\n')).toHaveLength(1);
    expect(writingWarnings('Closes #7, closes #8\n\n## Summary\n')).toHaveLength(1);
  });

  test('a quotation wrapped over two lines is one word, and an HTML tag is not a placeholder', () => {
    const words = Array.from({length: 20}, () => 'word').join(' ');
    expect(writingWarnings(`The owner said "${words}\n${words}" to us.`)).toEqual([]);
    expect(writingWarnings('<details>\n\nThe answer.\n')).toEqual([]);
  });

  test('TODO, TBD and a bare ellipsis are placeholders', () => {
    for (const line of ['TODO', '**TBD**', '...', '- <the answer>']) expect(writingWarnings(line)).toHaveLength(1);
  });

  test('a list item over 20 words warns unless it is a command', () => {
    const words = Array.from({length: 22}, () => 'word').join(' ');
    expect(writingWarnings(`Answer.\n\n- [ ] ${words}.`)).toHaveLength(1);
    expect(writingWarnings(`Answer.\n\n- [ ] \`bun run check\` ${words}.\n- $ ${words}`)).toEqual([]);
  });

  test('quoted text, code and tables with long lines are not reported', () => {
    const body = [
      'The answer.',
      `The owner said "${FORTY_WORDS}" to us.`,
      `> ${FORTY_WORDS}`,
      '```', FORTY_WORDS, '```',
      '- item', '      ```', `      ${FORTY_WORDS}`, '      ```',
      `| ${FORTY_WORDS} |`,
      `<!-- ${FORTY_WORDS} -->`,
      `Run \`${FORTY_WORDS}\` now.`,
    ].join('\n\n');
    expect(writingWarnings(body)).toEqual([]);
  });

  test('the shipped ticket and pull request templates give no writing warning', () => {
    for (const file of ['packs/base/files/ticket.md', 'packs/base/files/pr.md', 'packs/creative/files/ticket.md']) {
      expect({file, warnings: writingWarnings(readFileSync(join(plugin, file), 'utf8'))}).toEqual({file, warnings: []});
    }
  });
});
