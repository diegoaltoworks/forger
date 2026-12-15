import {describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {tableFindings} from './docs-check';
import {checkCommandRows, checkPackTables, checkSkillsNamed} from './tables';

const packs = [{id: 'ui', checks: ['ui.evidence', 'ui.tokens']}, {id: 'base', checks: ['base.x']}];

describe('checkPackTables', () => {
  const page = (rows: string) => `# P\n\n## The ui pack\n\n| Opinion | Rung |\n|---|---|\n${rows}\n\n## The next pack\n\n| \`ui.tokens\` | x |\n`;
  test('check docs fails a pack opinion missing from the packs page', () => {
    const found = checkPackTables('p.md', page('| `ui.evidence` | x |'), packs);
    expect(found.map(f => [f.rule, f.opinion])).toEqual([['pack-opinion-missing', 'docs.pack-opinions-listed']]);
    expect(found[0]?.detail).toContain('ui.tokens');
  });
  test('a row that lists several ids counts for each; a pack with no section is not read', () => {
    expect(checkPackTables('p.md', page('| `ui.evidence`, `ui.tokens` | x |'), packs)).toEqual([]);
  });
  test('an id outside a table row does not count', () => {
    expect(checkPackTables('p.md', page('| `ui.evidence` | x |\n\nProse names `ui.tokens`.'), packs)).toHaveLength(1);
  });
});

describe('checkCommandRows', () => {
  const page = '| Command | Role |\n|---|---|\n| `/forger:plan` | x |\n\nSee `/forger:desk` in prose.\n';
  test('check docs fails a command file with no row in the commands page', () => {
    const found = checkCommandRows('c.md', page, ['plan', 'desk']);
    expect(found.map(f => [f.rule, f.opinion])).toEqual([['command-row-missing', 'docs.command-rows']]);
    expect(found[0]?.detail).toContain('desk.md');
  });
});

describe('checkSkillsNamed', () => {
  test('check docs fails a shipped skill the skill slots page does not name', () => {
    const found = checkSkillsNamed('s.md', 'The `review` skill.\n', ['review', 'risk']);
    expect(found.map(f => [f.rule, f.opinion])).toEqual([['skill-not-named', 'docs.skills-named']]);
    expect(found[0]?.detail).toContain('"risk"');
  });
});

describe('tableFindings', () => {
  test('reads the shipped files and the pages of a project; none in a project without them', () => {
    const root = mkdtempSync(join(tmpdir(), 'tables-'));
    expect(tableFindings(root)).toEqual([]);
    mkdirSync(join(root, 'plugins/forger/packs/ui'), {recursive: true});
    mkdirSync(join(root, 'plugins/forger/commands'), {recursive: true});
    mkdirSync(join(root, 'plugins/forger/skills/risk'), {recursive: true});
    mkdirSync(join(root, 'docs/reference'), {recursive: true});
    writeFileSync(join(root, 'plugins/forger/packs/ui/pack.json'), JSON.stringify({id: 'ui', opinions: [{id: 'ui.evidence', rung: 'check'}, {id: 'ui.states', rung: 'template'}]}));
    writeFileSync(join(root, 'plugins/forger/commands/plan.md'), 'x');
    writeFileSync(join(root, 'plugins/forger/skills/risk/SKILL.md'), 'x');
    writeFileSync(join(root, 'docs/08-opinion-packs.md'), '## The ui pack\n\n| a |\n');
    writeFileSync(join(root, 'docs/reference/commands.md'), '# C\n');
    writeFileSync(join(root, 'docs/reference/skill-slots.md'), '# S\n');
    expect(tableFindings(root).map(f => f.rule)).toEqual(['pack-opinion-missing', 'command-row-missing', 'skill-not-named']);
  });
});
