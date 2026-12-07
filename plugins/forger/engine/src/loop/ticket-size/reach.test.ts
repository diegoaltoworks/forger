import {describe, expect, test} from 'bun:test';

import type {CommandResult} from '../../ports';
import {parseReaches, reachFindings, readOnlySearch} from './reach';

const found = (stdout: string, exitCode = 0, stderr = ''): CommandResult => ({stdout, stderr, exitCode});
const ticket = (guards: string, rest = ''): string => `${rest}\n## Acceptance\n\n- [ ] Gates green\n\n## Guards\n\n${guards}\n`;

describe('parseReaches', () => {
  test('reads each Reach line under Guards, backticked or not, and no other', () => {
    const body = `${ticket('- Reach: `git grep -l a`\nReach: git grep -l b\n<!-- Reach: git grep -l c -->')}\n## Notes\n\nReach: git grep -l d\n`;
    expect(parseReaches(body)).toEqual(['git grep -l a', 'git grep -l b']);
  });
});

describe('readOnlySearch', () => {
  test.each([
    ["git grep -l 'new Date()' -- src ':!*.test.ts'", "git 'grep' '-l' 'new Date()' '--' 'src' ':!*.test.ts'"],
    ['grep -rlE "a|b" --include=\'*.ts\' src', "grep '-rlE' 'a|b' '--include=*.ts' 'src'"],
    ['rg -l -g "*.ts" -e fetch src', "rg '-l' '-g' '*.ts' '-e' 'fetch' 'src'"],
    ["grep -rl \"it's\" src", "grep '-rl' 'it'\\''s' 'src'"],
  ])('runs %s with every argument quoted', (command, line) => {
    expect(readOnlySearch(command)).toEqual({ok: true, line});
  });

  test.each([
    'rm -rf src',
    'find . -name x -delete',
    'git log -l',
    'git -c core.pager=sh grep -l a',
    'git grep -l -Osh a',
    'git grep -l --open-files-in-pager=sh a',
    'git grep -l --no-index a',
    'rg -l --pre=sh a',
    'rg -lz a',
    'grep -rl a src > out',
    'grep -rl a src; rm x',
    'grep -rl a src | xargs rm',
    'grep -rl a $(rm x)',
    'grep -rl "$(rm x)" src',
    'grep -rl `rm x` src',
    'grep -rl a src & rm x',
    'grep -rl a src/*.ts',
    'grep -rl a /etc',
    'grep -rl a ../other',
    'grep -rl a ~/x',
    'grep -r a src',
    'grep -l a',
    'grep -rl',
    "grep -rl 'a src",
  ])('refuses %s', command => {
    expect(readOnlySearch(command).ok).toBe(false);
  });
});

describe('reachFindings', () => {
  const guards = 'Reach: git grep -l x';

  test('a file named under What exists, What to build or Placement is no problem', () => {
    const body = ticket(guards, '## What exists\n\n`src/a.ts`\n\n## What to build\n\nChange b.ts.\n\n## Placement\n\n`src/c.ts`');
    expect(reachFindings(body, () => found('./src/a.ts\nsrc/b.ts\nsrc/c.ts'))).toEqual({problems: [], warnings: []});
  });

  test('a search that matches nothing is no problem', () => {
    expect(reachFindings(ticket(guards), () => found('', 1))).toEqual({problems: [], warnings: []});
  });

  test('a search that fails is a problem, and a program that is not installed a warning', () => {
    expect(reachFindings(ticket(guards), () => found('', 2, 'bad regex\nmore')).problems).toEqual(['the reach `git grep -l x` failed with exit 2: bad regex']);
    const missing = reachFindings(ticket(guards), () => found('', 127));
    expect(missing.problems).toEqual([]);
    expect(missing.warnings).toHaveLength(1);
  });

  test('a long list of files is cut short', () => {
    const files = Array.from({length: 25}, (_, i) => `src/f${i}.ts`).join('\n');
    expect(reachFindings(ticket(guards), () => found(files)).problems[0]).toContain('and 5 more');
  });

  test('without a runner no search is run', () => {
    expect(reachFindings(ticket(guards))).toEqual({problems: [], warnings: []});
  });

  test.each(['Test `a guard scans the source` passes', 'Test `every runner is wrapped` passes', 'The `every call is logged` test passes'])('"%s" warns without a reach', criterion => {
    expect(reachFindings(`## Acceptance\n\n- [ ] ${criterion}\n`).warnings).toHaveLength(1);
  });

  test.each(['Every command exits 0', 'Test `parses a line` passes for every file', '`bun run scans` exits 0'])('"%s" names no scanning test', criterion => {
    expect(reachFindings(`## Acceptance\n\n- [ ] ${criterion}\n`).warnings).toEqual([]);
  });
});
