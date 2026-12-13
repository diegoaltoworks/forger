import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {splitFences} from './docs-content';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..', '..');
const PAGES = ['README.md', 'docs/reference/install.md', 'docs/getting-started.md'];
const INSTALL = 'docs/reference/install.md';
const NAMES: Record<string, string> = {claude: 'Claude Code', opencode: 'OpenCode', codex: 'Codex', copilot: 'Copilot'};

const read = (path: string) => readFileSync(join(REPO, path), 'utf8');

const commands = (text: string) =>
  splitFences(text)
    .fences.flatMap(f => f.body.split('\n'))
    .map(l => l.replace(/\s+#.*$/, '').trim());

function installCommands(text: string, harness: string): string[] {
  const wanted = harness === 'claude' ? /^claude plugin (marketplace add|install) / : new RegExp(`setup --harness ${harness}$`);
  return [...new Set(commands(text).filter(l => wanted.test(l)))];
}

const TABLE_PAGE = 'docs/getting-started.md';

// The page holds the harnesses in one table row each; the other pages fold a block per harness.
const block = (text: string, name: string, page = ''): string | undefined =>
  page === TABLE_PAGE ? text.split('\n').find(l => l.startsWith(`| ${name} |`)) : text.split(`<summary><b>${name}</b></summary>`)[1]?.split('</details>')[0];

const tableCommands = (row: string, harness: string) => [...new Set([...row.matchAll(/`([^`]+)`/g)].map(m => m[1]).filter(c => new RegExp(`setup --harness ${harness}$`).test(c)))];

describe('install commands', () => {
  test('every page names the skills command', () => {
    for (const page of PAGES) expect(read(page)).toContain('npx skills add diegoaltoworks/forger');
  });

  test('the install commands in the README, the install reference and getting started are the same for each harness', () => {
    const named = PAGES.flatMap(p => [...read(p).matchAll(/setup --harness ([a-z]+)/g)].map(m => m[1]));
    expect([...new Set([...named, 'claude'])].sort()).toEqual(Object.keys(NAMES).sort());

    for (const [harness, name] of Object.entries(NAMES)) {
      const expected = installCommands(read(INSTALL), harness);
      expect(expected).toHaveLength(harness === 'claude' ? 2 : 1);
      for (const page of PAGES.filter(p => p !== 'README.md')) {
        const text = read(page);
        if (page !== TABLE_PAGE || harness === 'claude') expect({page, harness, commands: installCommands(text, harness)}).toEqual({page, harness, commands: expected});
        if (page === TABLE_PAGE) {
          if (harness !== 'claude') expect({page, harness, row: tableCommands(block(text, name, page) ?? '', harness)}).toEqual({page, harness, row: expected});
          continue;
        }
        const folded = block(text, name) ?? '';
        expect({page, harness, folded: installCommands(folded, harness)}).toEqual({page, harness, folded: expected});
      }
    }
  });
});

describe('the skill and the update', () => {
  test('no page says that running the skill again updates forger', () => {
    for (const page of PAGES) {
      const flat = read(page).replace(/\s+/g, ' ');
      expect({page, found: /run the `forger(-install|-setup)?` skill again,? (and )?(then|to update)/i.test(flat)}).toEqual({page, found: false});
      expect({page, found: /To update,[^.]*run the `forger(-install|-setup)?` skill again/i.test(flat)}).toEqual({page, found: false});
      if (page !== 'README.md') expect(flat).toContain('updates nothing');
    }
  });

  test('the getting started table gives every other harness a row and says once that setup is run by hand', () => {
    const text = read(TABLE_PAGE);
    for (const name of ['OpenCode', 'Codex', 'Copilot']) expect(block(text, name, TABLE_PAGE)).toBeDefined();
    expect(text.replace(/\s+/g, ' ')).toMatch(/`forger-setup` skill/);
    expect(text).toContain('by\nhand');
  });

  test('each folded block says the install skill is run once and the setup skill in each project and setup is for running again by hand', () => {
    for (const [harness, name] of Object.entries(NAMES)) {
      if (harness === 'claude') continue;
      for (const page of PAGES.filter(p => p !== TABLE_PAGE && p !== 'README.md')) {
        const flat = (block(read(page), name) ?? '').replace(/\s+/g, ' ');
        expect({page, harness, ok: /forger-install/.test(flat) && /forger-setup/.test(flat) && /by hand/.test(flat)}).toEqual({page, harness, ok: true});
      }
    }
  });
});
