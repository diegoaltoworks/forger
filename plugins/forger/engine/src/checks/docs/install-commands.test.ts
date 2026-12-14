import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {splitFences} from './docs-content';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..', '..');
const PAGES = ['README.md', 'docs/reference/install.md'];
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

// The install reference folds a block per harness.
const block = (text: string, name: string): string | undefined => text.split(`<summary><b>${name}</b></summary>`)[1]?.split('</details>')[0];

describe('install commands', () => {
  test('every page names the skills command', () => {
    for (const page of PAGES) expect(read(page)).toContain('npx skills add diegoaltoworks/forger');
  });

  test('the install reference names the install commands of every harness', () => {
    const text = read(INSTALL);
    expect([...new Set([...text.matchAll(/setup --harness ([a-z]+)/g)].map(m => m[1])), 'claude'].sort()).toEqual(Object.keys(NAMES).sort());
    for (const [harness, name] of Object.entries(NAMES)) {
      const expected = installCommands(text, harness);
      expect(expected).toHaveLength(harness === 'claude' ? 2 : 1);
      expect({harness, folded: installCommands(block(text, name) ?? '', harness)}).toEqual({harness, folded: expected});
    }
  });

  test('the install reference and getting started carry the install diagram', () => {
    for (const page of [INSTALL, 'docs/getting-started.md']) {
      const text = read(page);
      expect({page, light: text.includes('forger-install-light.svg'), dark: text.includes('forger-install-dark.svg')}).toEqual({page, light: true, dark: true});
    }
  });
});

describe('the skill and the update', () => {
  test('no page says that running the skill again updates forger, and the install page names the command that does', () => {
    for (const page of PAGES) {
      const flat = read(page).replace(/\s+/g, ' ');
      expect({page, found: /run the `forger(-install|-setup)?` skill again,? (and )?(then|to update)/i.test(flat)}).toEqual({page, found: false});
      expect({page, found: /To update,[^.]*run the `forger(-install|-setup)?` skill again/i.test(flat)}).toEqual({page, found: false});
      if (page !== 'README.md') expect(flat).toContain('`forger install`');
    }
  });

  test('each folded block says the install skill is run once and the setup skill in each project and setup is for running again by hand', () => {
    for (const [harness, name] of Object.entries(NAMES)) {
      if (harness === 'claude') continue;
      for (const page of PAGES.filter(p => p !== 'README.md')) {
        const flat = (block(read(page), name) ?? '').replace(/\s+/g, ' ');
        expect({page, harness, ok: /forger-install/.test(flat) && /forger-setup/.test(flat) && /by hand/.test(flat)}).toEqual({page, harness, ok: true});
      }
    }
  });
});
