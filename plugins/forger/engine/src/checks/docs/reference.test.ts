import {describe, expect, test} from 'bun:test';
import {existsSync, mkdtempSync, mkdirSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {referenceFindings} from './docs-check';
import {checkCommandMentions, checkConfigKeys} from './reference';

const help = {check: '  check [--json] | check docs [--json]', run: '  run [N] [--detach]'};

describe('checkCommandMentions', () => {
  test('check docs fails a command or flag a page names that the help text lacks', () => {
    const text = 'Run `forger check --json`.\nThen `forger frobnicate`.\nAnd `bun x/bin/work.ts run --nope`.\n';
    const found = checkCommandMentions('docs/a.md', text, help);
    expect(found.map(f => [f.line, f.rule])).toEqual([[2, 'unknown-command'], [3, 'unknown-flag']]);
    expect(found[0]?.opinion).toBe('docs.commands-exist');
  });
  test('passes listed commands and flags, placeholders, --help and fenced blocks', () => {
    const text = 'Use `forger run --detach` or `forger check docs`, `forger <name>`, `forger run --help`.\n\n```sh\nforger frobnicate\n```\nThe `forger-state` branch.\n';
    expect(checkCommandMentions('docs/a.md', text, help)).toEqual([]);
  });
  test('a flag is matched whole, not as a prefix of a listed one', () => {
    expect(checkCommandMentions('docs/a.md', '`forger check --js`', help)).toHaveLength(1);
  });
});

describe('checkConfigKeys', () => {
  const page = (rows: string[]) => `# C\n\n| Field | Meaning |\n|---|---|\n${rows.join('\n')}\n\n## Next\n`;
  test('check docs fails a config key the configuration page lacks', () => {
    const found = checkConfigKeys('c.md', page(['| `repo` | x |']), ['repo', 'gates']);
    expect(found.map(f => [f.rule, f.opinion])).toEqual([['config-key-missing', 'docs.config-keys']]);
    expect(found[0]?.detail).toContain('"gates"');
  });
  test('fails a row for a key the config lacks; a dotted row stands for its top key', () => {
    const found = checkConfigKeys('c.md', page(['| `verify.setup` | x |', '| `verify.generated` | x |', '| `ghost` | x |']), ['verify']);
    expect(found.map(f => [f.line, f.rule])).toEqual([[7, 'config-key-unknown']]);
  });
  test('a page with no Field table fails', () => {
    expect(checkConfigKeys('c.md', '# C\n', ['repo'])).toHaveLength(1);
  });
});

describe('referenceFindings', () => {
  test('reads pages but not decision records, plans or the changelog', () => {
    const root = mkdtempSync(join(tmpdir(), 'ref-'));
    mkdirSync(join(root, 'docs/adr'), {recursive: true});
    const bad = 'Run `forger frobnicate`.\n';
    for (const f of ['docs/a.md', 'docs/adr/0001-x.md', 'docs/plan-x.md', 'CHANGELOG.md']) writeFileSync(join(root, f), bad);
    expect(existsSync(join(root, 'docs/a.md'))).toBe(true);
    const found = referenceFindings(root, ['docs/a.md', 'docs/adr/0001-x.md', 'docs/plan-x.md', 'CHANGELOG.md'], help);
    expect(found.map(f => f.file)).toEqual(['docs/a.md']);
  });
  test('without help text no command is compared', () => {
    const root = mkdtempSync(join(tmpdir(), 'ref-'));
    writeFileSync(join(root, 'a.md'), 'Run `forger frobnicate`.\n');
    expect(referenceFindings(root, ['a.md'], undefined)).toEqual([]);
  });
});
