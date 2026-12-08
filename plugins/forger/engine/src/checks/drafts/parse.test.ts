import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {draftAcceptanceRule, parseCriteria} from '../../loop';
import {draftsProblems, parseDrafts} from './parse';

const rule = draftAcceptanceRule({});

const draft = (title: string, over: {priority?: string; phase?: string; acceptance?: string | null; blocked?: string} = {}) => {
  const acceptance = over.acceptance === undefined ? '- [ ] `ls src` exits 0' : over.acceptance;
  return [
    `### ${title}`, '', `Priority: ${over.priority ?? 'P2'}`, `Phase: ${over.phase ?? 'expand'}`, '',
    '#### Problem', '', 'One folder holds it all.', '',
    '#### What to build', '', 'Folders.', '',
    ...(acceptance === null ? [] : ['#### Acceptance', '', acceptance, '']),
    '#### Knock-on', '', 'imports', '',
    '#### Blocked by', '', over.blocked ?? 'none', '',
  ].join('\n');
};
const doc = (...drafts: string[]) => `# Review\n\n## Drafted tickets\n\n${drafts.join('\n')}\n## Keep\n\n### not a draft\n`;
const problems = (...drafts: string[]) => draftsProblems(parseDrafts(doc(...drafts)), rule);

describe('drafted tickets', () => {
  test('a drafted ticket with every part parses into its title, priority, phase, sections and blockers', () => {
    const parsed = parseDrafts(doc(draft('Make folders', {priority: 'P1'}), draft('Move files', {phase: 'migrate', blocked: '- Make folders'})));
    expect(parsed.drafts).toHaveLength(2);
    expect(parsed.drafts[1]).toEqual({
      title: 'Move files',
      priority: 'P2',
      phase: 'migrate',
      sections: {Problem: 'One folder holds it all.', 'What to build': 'Folders.', Acceptance: '- [ ] `ls src` exits 0', 'Knock-on': 'imports', 'Blocked by': '- Make folders'},
      blockers: ['Make folders'],
    });
    expect(draftsProblems(parsed, rule)).toEqual([]);
  });

  test('check drafts refuses a draft with no acceptance section and names the draft', () => {
    expect(problems(draft('Make folders', {acceptance: null}))).toEqual(['draft "Make folders": has no "#### Acceptance" section']);
  });

  test('check drafts refuses a draft whose blocker is not a draft in the file', () => {
    expect(problems(draft('Make folders', {blocked: 'Rename it'}))).toEqual(['draft "Make folders": is blocked by "Rename it", which is not a draft in the file']);
  });

  test('check drafts refuses a draft whose criterion is not in a checkable form', () => {
    const [problem] = problems(draft('Make folders', {acceptance: '- [ ] the tree is tidy'}));
    expect(problem).toContain('draft "Make folders": "the tree is tidy" is not one of the four checkable forms');
  });

  test('refuses a missing or unknown priority and phase, a repeated title and an order that cannot be filed', () => {
    expect(problems(draft('A', {priority: 'high', phase: 'later'})).join('\n')).toMatch(/priority "high"[\s\S]*phase "later", which does not exist/);
    expect(problems('### Bare\n').filter(p => p.startsWith('draft "Bare": has no'))).toHaveLength(7);
    expect(problems(draft('A'), draft('A'))).toContain('draft "A": its title is used by another draft');
    expect(problems(draft('A', {phase: 'enforcement', blocked: 'B'}), draft('B'))).toEqual(['draft "A": is blocked by "B", which is of a later phase']);
    expect(problems(draft('A', {blocked: 'B'}), draft('B', {blocked: 'A'}))).toHaveLength(2);
  });

  test('check drafts refuses a draft with the title of a ticket listed as open from the last review', () => {
    const parsed = parseDrafts(`## Open from the last review\n\n- #12 Make folders: not started\n\n${doc(draft('Make folders'), draft('Move files'))}`);
    expect(parsed.carried).toEqual([12]);
    expect(draftsProblems(parsed, rule, [{number: 12, title: 'make folders'}])).toEqual(['draft "Make folders": #12 is open under this title ("## Open from the last review"); do not draft it again']);
    expect(draftsProblems(parsed, rule, [])).toEqual([]);
  });

  test('a heading inside a code block is text, not a draft', () => {
    const withFence = draft('A').replace('Folders.', '```md\n## Drafted\n### Not one\n```');
    expect(parseDrafts(doc(withFence)).drafts.map(d => d.title)).toEqual(['A']);
  });

  test('an empty section or "none" passes; free prose or no section does not', () => {
    expect(problems('')).toEqual([]);
    expect(problems('none')).toEqual([]);
    expect(problems('1. Enforcement: add the rules.')).toHaveLength(1);
    expect(draftsProblems(parseDrafts('# Review\n'), rule)).toEqual(['there is no "## Drafted tickets" section']);
  });

  test('the example in the structure review template passes', () => {
    const template = readFileSync(join(import.meta.dir, '../../../../packs/structure/files/structure-review.md'), 'utf-8');
    const example = template.split('\n').filter(l => l.startsWith('    ') || l === '').map(l => l.slice(4)).join('\n');
    const parsed = parseDrafts(example);
    expect(parsed.drafts).toHaveLength(1);
    expect(draftsProblems(parsed, rule)).toEqual([]);
    // The template is the review ticket's own text: the example's criterion must not become one of its criteria.
    expect(parseCriteria(template).map(c => c.text)).not.toContain('`check structure` exits 0');
  });
});
