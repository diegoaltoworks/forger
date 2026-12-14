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

/** The harness ids each row of a table whose first header cell is "Harness" names, one list per row; a row may name several, comma separated, and a row naming anything else is not a harness row. */
function harnessTables(text: string): string[][][] {
  const lines = text.split('\n').map(l => l.trim());
  const tables: string[][][] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\|\s*Harness\s*\|/.test(lines[i] ?? '')) continue;
    const rows: string[][] = [];
    for (let j = i + 2; j < lines.length && lines[j]?.startsWith('|'); j++) {
      const ids = (lines[j]?.split('|')[1] ?? '').replace(/`/g, '').toLowerCase().split(',').map(c => ALIASES[c.trim()] ?? c.trim());
      if (ids.every(id => ORDER.includes(id))) rows.push(ids);
    }
    tables.push(rows);
  }
  return tables;
}

/**
 * The rows put in the agreed order: each row names its harnesses in the agreed order; the row naming the first
 * harness leads, then rows naming several harnesses, then the harnesses that type something else, each by first harness.
 */
function agreed(rows: string[][]): string[][] {
  const at = (id: string) => ORDER.indexOf(id);
  const named = rows.map(r => ORDER.filter(id => r.includes(id)));
  const tier = (r: string[]) => (r.includes(ORDER[0] ?? '') ? 0 : r.length > 1 ? 1 : 2);
  return [...named].sort((x, y) => tier(x) - tier(y) || at(x[0] ?? '') - at(y[0] ?? ''));
}

describe('harness tables', () => {
  test('every harness table lists the harnesses in the one agreed order', () => {
    const files = ['README.md', ...pages(join(REPO, 'docs')).map(p => p.slice(REPO.length + 1))];
    let seen = 0;
    for (const file of files) {
      for (const rows of harnessTables(readFileSync(join(REPO, file), 'utf8'))) {
        seen++;
        expect([file, rows]).toEqual([file, agreed(rows)]);
      }
    }
    expect(seen).toBeGreaterThan(5);
  });

  test('a table out of order is caught', () => {
    const rows = harnessTables('| Harness | Command |\n|---|---|\n| OpenCode | `a` |\n| Claude Code | `b` |\n')[0] ?? [];
    expect(rows).toEqual([['opencode'], ['claude']]);
    expect(agreed(rows)).not.toEqual(rows);
  });

  test('a row naming several harnesses is read in full, and a harness that types something else follows it', () => {
    const rows = harnessTables('   | Harness | Command |\n   |---|---|\n   | Claude Code, Copilot, OpenCode | `a` |\n   | Codex | `b` |\n')[0] ?? [];
    expect(rows).toEqual([['claude', 'copilot', 'opencode'], ['codex']]);
    expect(agreed(rows)).toEqual(rows);
    const plan: string[][] = [['claude'], ['copilot', 'opencode'], ['codex']];
    expect(agreed(plan)).toEqual(plan);
    expect(agreed([['codex'], ['copilot', 'opencode'], ['claude']])).toEqual(plan);
    expect(agreed([['opencode', 'copilot']])).toEqual([['copilot', 'opencode']]);
    expect(harnessTables('| Harness | How |\n|---|---|\n| Cursor, OpenCode, Copilot | `a` |\n')).toEqual([[]]);
  });
});
