import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..', '..');
const ORDER = ['claude', 'codex', 'copilot', 'opencode'];
const ALIASES: Record<string, string> = {'claude code': 'claude'};

const pages = (dir: string): string[] =>
  readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? pages(path) : name.endsWith('.md') ? [path] : [];
  });

/** The harness id each row of a table whose first header cell is "Harness" names, when it names one. */
function harnessTables(text: string): string[][] {
  const lines = text.split('\n');
  const tables: string[][] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\|\s*Harness\s*\|/.test(lines[i])) continue;
    const ids: string[] = [];
    for (let j = i + 2; j < lines.length && lines[j].startsWith('|'); j++) {
      const cell = lines[j].split('|')[1].trim().replace(/`/g, '').toLowerCase();
      const id = ALIASES[cell] ?? cell;
      if (ORDER.includes(id)) ids.push(id);
    }
    tables.push(ids);
  }
  return tables;
}

describe('harness tables', () => {
  test('every harness table lists the harnesses in the one agreed order', () => {
    const files = ['README.md', ...pages(join(REPO, 'docs')).map(p => p.slice(REPO.length + 1))];
    let seen = 0;
    for (const file of files) {
      for (const ids of harnessTables(readFileSync(join(REPO, file), 'utf8'))) {
        seen++;
        expect([file, ids]).toEqual([file, ORDER.filter(id => ids.includes(id))]);
      }
    }
    expect(seen).toBeGreaterThan(5);
  });

  test('a table out of order is caught', () => {
    expect(harnessTables('| Harness | Command |\n|---|---|\n| OpenCode | `a` |\n| Claude Code | `b` |\n')).toEqual([['opencode', 'claude']]);
  });
});
