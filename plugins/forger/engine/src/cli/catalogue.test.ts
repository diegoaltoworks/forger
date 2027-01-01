import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join} from 'path';

import {CATALOGUE_PATH} from '../catalogue';
import {catalogue} from './catalogue';
import {fakeContext} from './fake-context.test';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const BASE = 'https://github.com/o/r';
const ROW = `| Loop hangs | no output | [#5](${BASE}/issues/5) |`;
const DOC = ['# Failure catalogue', '', '## Open', '', '| Failure | What it looks like | Issue |', '|---|---|---|', ROW, '', '## Fixed', '', '| Failure | What it looked like | Fixed by |', '|---|---|---|', ''].join('\n');

function project(text: string | null): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-catalogue-'));
  dirs.push(root);
  if (text !== null) {
    mkdirSync(dirname(join(root, CATALOGUE_PATH)), {recursive: true});
    writeFileSync(join(root, CATALOGUE_PATH), text);
  }
  return root;
}

function context(root: string, closed: boolean | null, values: Record<string, unknown> = {}) {
  return fakeContext({
    values,
    projectRoot: root,
    run: () => () => 'main\n',
    tracker: () => ({
      ticketFacts: () => {
        if (closed === null) throw new Error('offline');
        return new Map([[5, {closed, mergedPr: closed ? 9 : null}]]);
      },
    }),
  });
}

const held = (root: string): string => readFileSync(join(root, CATALOGUE_PATH), 'utf-8');

describe('catalogue', () => {
  test('lists each row and sets no exit code when the catalogue and the tracker agree', () => {
    const c = context(project(DOC), false);
    catalogue.run(c.ctx);
    expect(c.out).toEqual(['open\tLoop hangs']);
    expect(c.err).toEqual([]);
    expect(c.codes).toEqual([]);
  });

  test('names a row that disagrees with the tracker and exits 1 without writing', () => {
    const root = project(DOC);
    const c = context(root, true);
    catalogue.run(c.ctx);
    expect(c.err.join('\n')).toContain(`${CATALOGUE_PATH}:7: catalogue-open-no-issue`);
    expect(c.codes).toEqual([1]);
    expect(held(root)).toBe(DOC);
  });

  test('--update moves the row to Fixed, naming the merged PR', () => {
    const root = project(DOC);
    const c = context(root, true, {update: true});
    catalogue.run(c.ctx);
    expect(held(root)).toContain(`merged in [#9](${BASE}/pull/9)`);
    expect(c.out).toEqual(['fixed\tLoop hangs', `catalogue: updated ${CATALOGUE_PATH}`]);
    expect(c.codes).toEqual([]);
  });

  test('--json prints the rows and the problems', () => {
    const c = context(project(DOC), false, {json: true});
    catalogue.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '')).toEqual({updated: false, entries: [{title: 'Loop hangs', status: 'open', issues: [5], prs: []}], problems: []});
  });

  test('refuses a missing catalogue and an unreachable tracker', () => {
    const missing = context(project(null), false);
    catalogue.run(missing.ctx);
    expect(missing.err).toEqual([`catalogue: ${CATALOGUE_PATH} does not exist`]);
    expect(missing.codes).toEqual([1]);
    const offline = context(project(DOC), null);
    catalogue.run(offline.ctx);
    expect(offline.err.join('\n')).toContain('the tracker could not be reached');
    expect(offline.codes).toEqual([1]);
  });
});
