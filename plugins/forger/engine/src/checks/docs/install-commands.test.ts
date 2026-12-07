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
  const wanted = harness === 'claude' ? /^claude plugin (marketplace add|install) / : new RegExp(`^git clone |setup --harness ${harness}$`);
  return [...new Set(commands(text).filter(l => wanted.test(l)))];
}

const block = (text: string, name: string) => text.split(`<summary><b>${name}</b></summary>`)[1]?.split('</details>')[0];

describe('install commands', () => {
  test('the install commands in the README, the install reference and getting started are the same for each harness', () => {
    const named = PAGES.flatMap(p => [...read(p).matchAll(/setup --harness ([a-z]+)/g)].map(m => m[1]));
    expect([...new Set([...named, 'claude'])].sort()).toEqual(Object.keys(NAMES).sort());

    for (const [harness, name] of Object.entries(NAMES)) {
      const expected = installCommands(read(PAGES[0]), harness);
      expect(expected).toHaveLength(2);
      for (const page of PAGES) {
        const text = read(page);
        expect({page, harness, commands: installCommands(text, harness)}).toEqual({page, harness, commands: expected});
        // The README keeps its default harness in the open.
        if (page === PAGES[0] && harness === 'claude') continue;
        const folded = block(text, name) ?? '';
        expect({page, harness, folded: installCommands(folded, harness)}).toEqual({page, harness, folded: expected});
      }
    }
  });
});
