import {describe, expect, test} from 'bun:test';

import {hasNotSplit, pathsIn, sizeProblems, type TreeFacts} from './problems';

const tree: TreeFacts = {has: path => path === 'docs/guide.md', hasRoot: name => name === 'docs' || name === 'src'};
const ticket = (criterion: string, rest = ''): string => `${rest}\n## Acceptance\n\n- [ ] ${criterion}\n`;

describe('pathsIn', () => {
  test('reads a backticked path, without its line number or leading ./', () => {
    expect(pathsIn('see `./src/a.ts:12`, `src/b/` and `cart.test.ts`', tree)).toEqual(['src/a.ts', 'src/b', 'cart.test.ts']);
  });

  test('leaves commands, labels, names, branches, URLs, globs and home or absolute paths', () => {
    const text = '`bun test src/a.ts` `effort:large` `needs-info` `origin/main` `owner/repo` `@types/node` `https://a.test/x.js` `src/**/*.ts` `~/x.ts` `/tmp/x.ts` `<dir>/x.ts` `Node.js` `state.json` `../x.ts`';
    expect(pathsIn(text, tree)).toEqual([]);
  });
});

describe('sizeProblems', () => {
  test('a path that exists, or that What to build names in part, is no problem', () => {
    expect(sizeProblems(ticket('`docs/guide.md` reports it'), {tree})).toEqual([]);
    expect(sizeProblems(ticket('Tests in `src/new/a.test.ts` pass', '## What to build\n\nAdd a.test.ts to it.'), {tree})).toEqual([]);
    expect(sizeProblems(ticket('Tests in `a.test.ts` pass', '## Placement\n\n`src/new/a.test.ts`'), {tree})).toEqual([]);
  });

  test('a folder under Placement does not name the files in it', () => {
    expect(sizeProblems(ticket('Tests in `src/new/a.test.ts` pass', '## Placement\n\n`src/new`'), {tree})).toHaveLength(1);
  });

  test('without a tree no path is checked', () => {
    expect(sizeProblems(ticket('Tests in `src/a.test.ts` pass'), {})).toEqual([]);
  });

  test.each([
    'After the merge the base run is green',
    'The page loads after merging',
    'Once merged, the job runs',
    'When this PR is merged the release exists',
    'Once the pull request has been merged, the tag exists',
  ])('"%s" holds only after the merge', criterion => {
    expect(sizeProblems(ticket(criterion), {tree})).toHaveLength(1);
  });

  test.each([
    'Test `closes the issue after the merge` passes',
    'A test asserts that after a merge the label is removed',
    'The command prints "run again after the merge"',
    'A test asserts the retry after merge conflicts',
  ])('"%s" is about the product', criterion => {
    expect(sizeProblems(ticket(criterion), {tree})).toEqual([]);
  });

  test('only effort large asks for a reason', () => {
    expect(sizeProblems(ticket('Gates green'), {effort: 'medium'})).toEqual([]);
    expect(sizeProblems(ticket('Gates green'), {effort: 'large'})).toHaveLength(1);
  });

  test('Not split counts only as an entry that begins so, under Decisions', () => {
    expect(hasNotSplit('## Decisions\n\n- Not split: x')).toBe(true);
    expect(hasNotSplit('## Decisions\n\n- It is Not split: x')).toBe(false);
    expect(hasNotSplit('## Notes\n\n- Not split: x')).toBe(false);
  });
});
