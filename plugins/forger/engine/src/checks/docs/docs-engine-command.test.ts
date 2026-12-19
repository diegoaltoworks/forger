import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'fs';
import {join, relative} from 'path';

const docsDir = join(import.meta.dir, '../../../../../../docs');

const pages = (dir: string): string[] =>
  readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'adr' ? [] : pages(path);
    return entry.name.endsWith('.md') && !entry.name.startsWith('plan-') ? [path] : [];
  });

const bareWork = (text: string): string[] =>
  [...text.matchAll(/`([^`\n]+)`/g)].map(m => m[1] ?? '').filter(code => /^work(\s|$)/.test(code));

describe('docs engine command', () => {
  test('no page names the engine as a bare work command', () => {
    const found = pages(docsDir).flatMap(file =>
      bareWork(readFileSync(file, 'utf-8')).map(code => `${relative(docsDir, file)}: ${code}`),
    );
    expect(found).toEqual([]);
  });

  test('the matcher catches a bare work command and spares others', () => {
    expect(bareWork('run `work catalogue --update` now')).toEqual(['work catalogue --update']);
    expect(bareWork('`forger catalogue` and `bun x/bin/work.ts check` and `work.ts`')).toEqual([]);
  });
});
