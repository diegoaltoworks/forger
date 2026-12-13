import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {blankCodeSpans, splitFences} from './docs-content';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..', '..');

const markdown = () =>
  Bun.spawnSync(['git', 'ls-files', '*.md'], {cwd: REPO})
    .stdout.toString()
    .split('\n')
    .filter(f => f !== '' && !f.includes('/fixtures/'));

/** What stops a `<details>` block from rendering: no summary, no closing tag, or Markdown not set off by blank lines. */
function detailsProblems(text: string): string[] {
  const raw = text.split('\n');
  const tags = splitFences(text).prose.map(blankCodeSpans);
  const out: string[] = [];
  const open: number[] = [];
  tags.forEach((line, i) => {
    if (line.includes('<details')) {
      open.push(i + 1);
      if (!/^<summary>.+<\/summary>$/.test((raw[i + 1] ?? '').trim())) out.push(`line ${i + 1}: no summary on the next line`);
      else if (raw[i + 2] !== '') out.push(`line ${i + 2}: no blank line after the summary`);
    }
    if (line.includes('</details>')) {
      if (open.pop() === undefined) out.push(`line ${i + 1}: closes no block`);
      else if (raw[i - 1] !== '') out.push(`line ${i + 1}: no blank line before the closing tag`);
    }
  });
  return [...out, ...open.map(line => `line ${line}: never closed`)];
}

describe('details blocks', () => {
  test('every details block in the docs is closed and has a summary', () => {
    const files = markdown();
    expect(files).toContain('docs/getting-started.md');
    expect(files.flatMap(f => detailsProblems(readFileSync(join(REPO, f), 'utf8')).map(p => `${f}: ${p}`))).toEqual([]);
  });

  test('each way a block breaks is named', () => {
    const good = '<details>\n<summary><b>A</b></summary>\n\ntext\n\n</details>\n';
    expect(detailsProblems(good)).toEqual([]);
    expect(detailsProblems(good.replace(/^(?=.)/gm, '   '))).toEqual([]);
    expect(detailsProblems('Use `<details>`.\n\n```\n<details>\n```\n')).toEqual([]);
    expect(detailsProblems('<details>\n\ntext\n\n</details>\n')).toEqual(['line 1: no summary on the next line']);
    expect(detailsProblems(good.replace('</details>\n', ''))).toEqual(['line 1: never closed']);
    expect(detailsProblems('</details>\n')).toEqual(['line 1: closes no block']);
    expect(detailsProblems(good.replace('</summary>\n\n', '</summary>\n'))).toEqual(['line 2: no blank line after the summary']);
    expect(detailsProblems(good.replace('\n\n</details>', '\n</details>'))).toEqual(['line 5: no blank line before the closing tag']);
  });
});
