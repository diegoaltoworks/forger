import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {githubTracker} from '../../tracker';
import {checkTicketCriteria} from '../criteria';
import {eventLine, terminalEvent, type EventKind} from '../events';
import {mergesSinceReview, reviewBody, reviewDue, reviewHeld, STRUCTURE_REVIEW} from './structure-review';
import {fileStructureReview} from './structure-review-io';
import {createReviewIssue} from './schedule';

const TEMPLATE = join(import.meta.dir, '../../../../packs/structure/files/structure-review.md');

const events = (...kinds: EventKind[]) => kinds.map(k => terminalEvent(k, 1, null, null));
const text = (...kinds: EventKind[]) => events(...kinds).map(eventLine).join('');
const many = (n: number): EventKind[] => Array.from({length: n}, () => 'merged' as const);

describe('mergesSinceReview', () => {
  test('counts from the start when no review was filed', () => {
    expect(mergesSinceReview(events('picked', 'merged', 'merged'))).toBe(2);
  });
  test('restarts at the last filed review', () => {
    expect(mergesSinceReview(events('merged', 'merged', 'structure_review_filed', 'merged'))).toBe(1);
  });
});

describe('reviewDue', () => {
  const cfg = {every_merged: 5, warnings_over: 10};
  const facts = {merged: 0, baselineEntries: 0, reviewOpen: false};
  test('a merge that brings the count to every_merged is due, and says why', () => {
    expect(reviewDue(cfg, {...facts, merged: 4})).toBeNull();
    expect(reviewDue(cfg, {...facts, merged: 5})).toContain('every_merged 5');
  });
  test('a baseline over warnings_over is due early', () => {
    expect(reviewDue(cfg, {...facts, baselineEntries: 10})).toBeNull();
    expect(reviewDue(cfg, {...facts, baselineEntries: 11})).toContain('warnings_over 10');
  });
  test('no review is due while one is open', () => {
    expect(reviewDue(cfg, {merged: 50, baselineEntries: 50, reviewOpen: true})).toBeNull();
  });
  test('a threshold of 0 turns that trigger off', () => {
    expect(reviewDue({every_merged: 0, warnings_over: 10}, {...facts, merged: 99})).toBeNull();
    expect(reviewDue({every_merged: 5, warnings_over: 0}, {...facts, baselineEntries: 99})).toBeNull();
  });
});

describe('fileStructureReview', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  });
  function project(review: object, entries = 0): string {
    const root = mkdtempSync(join(tmpdir(), 'forger-structure-review-'));
    dirs.push(root);
    mkdirSync(join(root, '.forger'));
    writeFileSync(join(root, '.forger/structure.json'), JSON.stringify({review}));
    writeFileSync(join(root, '.forger/structure-baseline.json'), JSON.stringify({entries: Array.from({length: entries}, (_, i) => ({rule: 'structure.folder-size', path: `d${i}`, count: 20}))}));
    return root;
  }
  function tracker(open = '[]') {
    const commands: string[] = [];
    return {commands, tracker: githubTracker((cmd: string): string => (commands.push(cmd), cmd.includes('issue list') ? open : ''))};
  }
  const OPEN = JSON.stringify([{number: 77, title: 'review'}]);
  const body = readFileSync(TEMPLATE, 'utf-8');

  test('a merge that brings the count to every_merged files one structure review and records why', () => {
    const t = tracker();
    const reason = fileStructureReview(project({every_merged: 3, warnings_over: 0}), t.tracker, 'ready-for-agent', text(...many(3)), body);
    expect(reason).toContain('3 tickets merged');
    const created = t.commands.filter(c => c.includes('issue create'));
    expect(created).toHaveLength(1);
    expect(created[0]).toContain("--label 'structure-review'");
    expect(created[0]).toContain("--label 'ready-for-agent'");
  });

  test('a baseline over warnings_over files a structure review early', () => {
    const t = tracker();
    const reason = fileStructureReview(project({every_merged: 0, warnings_over: 2}, 3), t.tracker, 'ready-for-agent', text('merged'), body);
    expect(reason).toContain('3 entries');
    expect(t.commands.some(c => c.includes('issue create'))).toBe(true);
  });

  test('no review is filed while one with the structure-review label is open', () => {
    const t = tracker(OPEN);
    expect(fileStructureReview(project({every_merged: 1, warnings_over: 0}), t.tracker, 'ready-for-agent', text(...many(5)), body)).toBeNull();
    expect(t.commands.some(c => c.includes('issue create'))).toBe(false);
  });

  test('a threshold of 0 turns that trigger off', () => {
    const t = tracker();
    expect(fileStructureReview(project({every_merged: 0, warnings_over: 0}, 99), t.tracker, 'ready-for-agent', text(...many(99)), body)).toBeNull();
  });

  test('a project without the structure pack is left alone', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-structure-review-'));
    dirs.push(root);
    const t = tracker();
    expect(fileStructureReview(root, t.tracker, 'ready-for-agent', text(...many(99)), body)).toBeNull();
    expect(t.commands).toEqual([]);
  });

  test('the filed review\'s acceptance criteria pass check ticket', () => {
    const check = checkTicketCriteria(body);
    expect(check.problems).toEqual([]);
    expect(check.ok).toBe(true);
  });
});

describe('a review filed through the tracker', () => {
  test('a due review is filed through the tracker with its label and the intake label', () => {
    const applied: unknown[] = [];
    const tracker = {queue: 'tracker', list: () => [], apply: (w: unknown) => (applied.push(w), '')} as never;
    createReviewIssue(tracker, STRUCTURE_REVIEW, 'ready-for-agent', 'body');
    expect(applied).toEqual([{kind: 'file', title: STRUCTURE_REVIEW.title, body: 'body', labels: ['structure-review', 'ready-for-agent']}]);
  });
});

describe('the hold on the tickets of the last review', () => {
  const cfg = {every_merged: 3, warnings_over: 0};
  const facts = {merged: 3, baselineEntries: 0, reviewOpen: false};
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  });

  /** The event file after a review whose drafts became #11 and #12, and `merged` merges since it was filed. */
  const record = (merged: number) =>
    [terminalEvent('structure_review_filed', 1, null, 'due'), terminalEvent('structure_tickets_filed', 2, 'issue-7', 'filed', new Date(), {filed: [11, 12]}), ...events(...many(merged))].map(eventLine).join('');

  function project(): string {
    const root = mkdtempSync(join(tmpdir(), 'forger-structure-hold-'));
    dirs.push(root);
    mkdirSync(join(root, '.forger'));
    writeFileSync(join(root, '.forger/structure.json'), JSON.stringify({review: cfg}));
    return root;
  }

  function tracker(open: number[]) {
    const bodies: string[] = [];
    const t = {
      queue: 'tracker',
      list: () => [],
      title: (n: number) => `Ticket ${n}`,
      ticketFacts: (numbers: number[]) => new Map(numbers.map(n => [n, {closed: !open.includes(n), mergedPr: null}])),
      apply: (w: {body: string}) => (bodies.push(w.body), ''),
    } as never;
    return {tracker: t, bodies};
  }

  const run = (open: number[], eventsText: string) => {
    const t = tracker(open);
    const held: string[] = [];
    const reason = fileStructureReview(project(), t.tracker, 'ready-for-agent', eventsText, 'template\n', r => held.push(r));
    return {reason, held, bodies: t.bodies};
  };

  test('a review is not due while a ticket from the last review is open', () => {
    expect(reviewDue(cfg, {...facts, openFromLast: [12]})).toBeNull();
    const done = run([12], record(3));
    expect(done.reason).toBeNull();
    expect(done.bodies).toEqual([]);
  });

  test('a review is due again once every ticket from the last review closed', () => {
    expect(reviewDue(cfg, {...facts, openFromLast: []})).toContain('every_merged 3');
    const done = run([], record(3));
    expect(done.reason).toContain('every_merged 3');
    expect(done.bodies).toEqual(['template\n']);
  });

  test('a review is due at twice every_merged even with tickets from the last review open', () => {
    expect(reviewDue(cfg, {...facts, merged: 5, openFromLast: [12]})).toBeNull();
    expect(reviewDue(cfg, {...facts, merged: 6, openFromLast: [12]})).toContain('6 tickets merged');
    expect(run([12], record(6)).reason).toContain('6 tickets merged');
  });

  test('with every_merged off, only the tickets closing ends the hold', () => {
    const off = {every_merged: 0, warnings_over: 1};
    expect(reviewDue(off, {...facts, merged: 99, baselineEntries: 2, openFromLast: [12]})).toBeNull();
    expect(reviewDue(off, {...facts, baselineEntries: 2, openFromLast: []})).toContain('warnings_over 1');
  });

  test('a review held by open tickets is logged once with the tickets that hold it', () => {
    const first = run([11, 12], record(3));
    expect(first.held).toHaveLength(1);
    expect(first.held[0]!).toContain('#11, #12');
    const after = record(4) + eventLine(terminalEvent('structure_review_held', 3, null, first.held[0]!));
    expect(run([11, 12], after).held).toEqual([]);
  });

  test('a review below its threshold or with one open records no hold', () => {
    expect(run([12], record(2)).held).toEqual([]);
    expect(reviewHeld(cfg, {...facts, reviewOpen: true, openFromLast: [12]})).toBeNull();
  });

  test('a review filed past the hold lists the open tickets of the last review in its body', () => {
    const [body] = run([12], record(6)).bodies;
    expect(body).toStartWith('template\n');
    expect(body).toContain('## Open from the last review');
    expect(body).toContain('- #12 Ticket 12');
    expect(body).not.toContain('#11');
  });
});

describe('the review ticket text', () => {
  test('names the configured document path', () => {
    const body = reviewBody('Write `docs/review-code-structure.md`.\n- [ ] `ls docs/review-code-structure.md` exits 0', [], 'docs/process/review.md');
    expect(body).toBe('Write `docs/process/review.md`.\n- [ ] `ls docs/process/review.md` exits 0');
  });
});
