import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {splitFences} from './docs-content';

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..', '..');
const PAGES = ['README.md', 'docs/reference/install.md', 'docs/getting-started.md'];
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

const block = (text: string, name: string) => text.split(`<summary><b>${name}</b></summary>`)[1]?.split('</details>')[0];

describe('install commands', () => {
  test('every page names the skills command', () => {
    for (const page of PAGES) expect(read(page)).toContain('npx skills add diegoaltoworks/forger');
  });

  test('the install commands in the README, the install reference and getting started are the same for each harness', () => {
    const named = PAGES.flatMap(p => [...read(p).matchAll(/setup --harness ([a-z]+)/g)].map(m => m[1]));
    expect([...new Set([...named, 'claude'])].sort()).toEqual(Object.keys(NAMES).sort());

    for (const [harness, name] of Object.entries(NAMES)) {
      const expected = installCommands(read(PAGES[0]), harness);
      expect(expected).toHaveLength(harness === 'claude' ? 2 : 1);
      for (const page of PAGES) {
        const text = read(page);
        expect({page, harness, commands: installCommands(text, harness)}).toEqual({page, harness, commands: expected});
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
      expect({page, found: /run the `forger` skill again,? (and )?(then|to update)/i.test(flat)}).toEqual({page, found: false});
      expect({page, found: /To update,[^.]*run the `forger` skill again/i.test(flat)}).toEqual({page, found: false});
      expect(flat).toContain('updates nothing');
    }
  });

  test('each folded block says the session runs the skill between the two lines and setup is for running again by hand', () => {
    for (const [harness, name] of Object.entries(NAMES)) {
      if (harness === 'claude') continue;
      for (const page of PAGES) {
        const flat = (block(read(page), name) ?? '').replace(/\s+/g, ' ');
        expect({page, harness, ok: /run the `?forger`? skill/i.test(flat) && /by hand/.test(flat)}).toEqual({page, harness, ok: true});
      }
    }
  });
});
