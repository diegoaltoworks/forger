import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..', '..');

const SKIPPED = /^(docs\/adr\/|docs\/plans?\/|docs\/archive\/|archive\/|plans?\/)|\/fixtures\//;

const pages = () =>
  Bun.spawnSync(['git', 'ls-files', '*.md'], {cwd: REPO})
    .stdout.toString()
    .split('\n')
    .filter(f => f !== '' && !SKIPPED.test(f));

/** Each `picture` element for a diagram file that no link surrounds. */
function unlinkedDiagrams(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/<picture>[\s\S]*?<\/picture>/g)) {
    const files = [...m[0].matchAll(/(?:src|srcset)="[^"]*assets\/diagrams\/([^"]+)"/g)].map(x => x[1]);
    if (files.length === 0) continue;
    const before = text.slice(0, m.index);
    const after = text.slice((m.index ?? 0) + m[0].length);
    const open = before.lastIndexOf('<a ');
    const wrapped = open > before.lastIndexOf('</a>') && /^\s*<\/a>/.test(after);
    const href = wrapped ? /href="[^"]*assets\/diagrams\/([^"]+)"/.exec(before.slice(open))?.[1] : undefined;
    if (href === undefined || !files.includes(href)) out.push(files[0] ?? '');
  }
  return out;
}

describe('diagram links', () => {
  test('every diagram on a page links to its own file', () => {
    const files = pages();
    expect(files).toContain('README.md');
    const withDiagrams = files.filter(f => readFileSync(join(REPO, f), 'utf8').includes('assets/diagrams/'));
    expect(withDiagrams).toContain('docs/04-managing-the-loop.md');
    expect(withDiagrams.flatMap(f => unlinkedDiagrams(readFileSync(join(REPO, f), 'utf8')).map(d => `${f}: ${d}`))).toEqual([]);
  });

  test('a bare picture is named, a wrapped one is not', () => {
    const pic = '<picture>\n<source srcset="assets/diagrams/a-dark.svg">\n<img src="assets/diagrams/a-light.svg">\n</picture>';
    expect(unlinkedDiagrams(pic)).toEqual(['a-dark.svg']);
    expect(unlinkedDiagrams(`<a href="assets/diagrams/a-light.svg">\n${pic}\n</a>`)).toEqual([]);
    expect(unlinkedDiagrams(`<a href="other.md">\n${pic}\n</a>`)).toEqual(['a-dark.svg']);
    expect(unlinkedDiagrams('<picture><img src="assets/brand/x.svg"></picture>')).toEqual([]);
  });
});
