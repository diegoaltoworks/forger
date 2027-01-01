import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {localStateFor} from '../../adapters';
import {backlogFrom} from '../../backlog';
import {mergeConfig} from '../../config';
import type {Tracker, TrackerWrite} from '../../ports';
import {draftAcceptanceRule} from '../criteria';
import {terminalEvent} from '../events';
import {AutomationRunner} from '../runner';
import {fileStructureTickets, type FileDraftsDeps} from './file-drafts';

const draft = (title: string, phase: string, blocked = 'none') =>
  `### ${title}\n\nPriority: P1\nPhase: ${phase}\n\n#### Problem\n\np\n\n#### What to build\n\nw\n\n#### Acceptance\n\n- [ ] \`ls src\` exits 0\n\n#### Knock-on\n\nnone\n\n#### Blocked by\n\n${blocked}\n`;

const REVIEW_DOC = `## Drafted tickets\n\n${[draft('Empty the baseline', 'contract'), draft('Move the readers', 'migrate', 'Move the writers'), draft('Move the writers', 'migrate'), draft('Add the rules', 'enforcement')].join('\n')}`;

/** A tracker that holds what it is told, numbering filed tickets from 101. */
function fakeTracker(labels = ['structure-review']) {
  const tickets = new Map<number, {title: string; body: string; labels: string[]; native: number[]}>();
  const tracker = {
    queue: 'tracker',
    labels: () => labels,
    links: (n: number) => {
      const t = tickets.get(n);
      return t ? {ref: String(n), body: t.body, native: [...t.native]} : null;
    },
    apply: (w: TrackerWrite) => {
      let stdout = '';
      if (w.kind === 'file') {
        const n = 101 + tickets.size;
        tickets.set(n, {title: w.title, body: w.body, labels: [...w.labels], native: []});
        stdout = `https://example.invalid/issues/${n}`;
      } else if (w.kind === 'block') tickets.get(Number(w.blocked))?.native.push(Number(w.blocker));
      else if (w.kind === 'labels') tickets.get(w.ticket)?.labels.push(...w.add);
      return {stdout, stderr: '', exitCode: 0};
    },
  } as unknown as Tracker;
  return {tracker, tickets};
}

const deps = (tracker: Tracker, doc: string, exitCode = 0): FileDraftsDeps => ({
  tracker,
  run: () => ({stdout: doc, stderr: exitCode === 0 ? '' : 'no such path', exitCode}),
  base: 'main',
  intakeLabel: 'ready-for-agent',
  acceptance: draftAcceptanceRule({}),
  document: () => 'docs/review-code-structure.md',
});

describe('filing the drafts of a merged structure review', () => {
  test('a merged structure review files one queued ticket for each draft, in phase order', () => {
    const {tracker, tickets} = fakeTracker();
    const done = fileStructureTickets(deps(tracker, REVIEW_DOC), 'issue-7', []);
    expect([...tickets.values()].map(t => t.title)).toEqual(['Add the rules', 'Move the writers', 'Move the readers', 'Empty the baseline']);
    for (const t of tickets.values()) expect(t.labels).toEqual(['P1', 'ready-for-agent']);
    expect(tickets.get(101)?.body).toContain('Drafted by the structure review #7 (`docs/review-code-structure.md`), phase enforcement.');
    expect(tickets.get(101)?.body).toContain('## Acceptance\n\n- [ ] `ls src` exits 0');
    expect(done?.filed).toEqual([101, 102, 103, 104]);
  });

  test('a filed draft is linked as blocked by the drafts it names and by the phase before it', () => {
    const {tracker, tickets} = fakeTracker();
    fileStructureTickets(deps(tracker, REVIEW_DOC), 'issue-7', []);
    expect([...tickets.values()].map(t => t.native)).toEqual([[], [101], [102, 101], [103, 102]]);
    expect(tickets.get(103)?.body).toContain('## Blocked by\n\n- #102\n- #101');
  });

  test('a draft of a ticket still open from the last review files nothing', () => {
    const {tracker, tickets} = fakeTracker();
    Object.assign(tracker, {ticketFacts: () => new Map([[12, {closed: false, mergedPr: null}]]), title: () => 'Add the rules'});
    const done = fileStructureTickets(deps(tracker, `## Open from the last review\n\n- #12 not started\n\n${REVIEW_DOC}`), 'issue-7', []);
    expect(done?.reason).toContain('#12 is open under this title');
    expect(tickets.size).toBe(0);
  });

  test('a ticket that is no structure review files nothing', () => {
    const {tracker, tickets} = fakeTracker(['enhancement']);
    expect(fileStructureTickets(deps(tracker, REVIEW_DOC), 'issue-7', [])).toBeNull();
    expect(tickets.size).toBe(0);
  });

  test('a second merge of the same review files nothing', () => {
    const {tracker, tickets} = fakeTracker();
    expect(fileStructureTickets(deps(tracker, REVIEW_DOC), 'issue-7', [terminalEvent('structure_tickets_filed', 1, 'issue-7', 'done')])).toBeNull();
    expect(tickets.size).toBe(0);
  });

  test('drafts that cannot be filed or read are said in the reason', () => {
    const {tracker, tickets} = fakeTracker();
    expect(fileStructureTickets(deps(tracker, '## Drafted tickets\n\nfile some\n'), 'issue-7', [])?.reason).toStartWith('filed nothing from #7:');
    expect(fileStructureTickets(deps(tracker, '', 128), 'issue-7', [])).toMatchObject({unfiled: true, reason: expect.stringContaining('could not read docs/review-code-structure.md')});
    expect(tickets.size).toBe(0);
  });

  test('drafts are read from the configured document path', () => {
    const {tracker, tickets} = fakeTracker();
    const calls: string[] = [];
    const configured: FileDraftsDeps = {
      ...deps(tracker, REVIEW_DOC),
      run: cmd => { calls.push(cmd); return {stdout: REVIEW_DOC, stderr: '', exitCode: 0}; },
      document: () => 'docs/process/review-code-structure.md',
    };
    expect(fileStructureTickets(configured, 'issue-7', [])?.unfiled).toBe(false);
    expect(calls).toContain("git show 'origin/''main'':docs/process/review-code-structure.md'");
    expect(tickets.get(101)?.body).toContain('(`docs/process/review-code-structure.md`)');
  });

  test('a ticket whose blockers could not be linked is left out of the queue', () => {
    const {tracker, tickets} = fakeTracker();
    const apply = tracker.apply.bind(tracker) as (w: TrackerWrite) => unknown;
    const failing = {...tracker, apply: (w: TrackerWrite) => {
      if (w.kind === 'block') return {stdout: '', stderr: 'no link', exitCode: 1};
      return apply(w);
    }} as unknown as Tracker;
    const done = fileStructureTickets(deps(failing, REVIEW_DOC), 'issue-7', []);
    expect(done?.filed).toEqual([101, 102]);
    expect(done?.reason).toContain('#102 was filed and not queued: it could not be linked as blocked by #101: no link');
    expect(tickets.get(102)?.labels).toEqual(['P1']);
  });
});

describe('the runner after a merge', () => {
  const roots: string[] = [];
  afterEach(() => { for (const r of roots.splice(0)) rmSync(r, {recursive: true, force: true}); });

  function eventsAfterMerge(doc: string, structure?: string, calls: string[] = []) {
    const root = mkdtempSync(join(tmpdir(), 'drafts-'));
    roots.push(root);
    mkdirSync(join(root, '.forger'));
    if (structure !== undefined) writeFileSync(join(root, '.forger', 'structure.json'), structure);
    const config = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent'}});
    const gitRunner = (cmd: string): string => (cmd.includes('--json labels') ? 'structure-review\n' : '');
    let filed = 100;
    const gitCapture = (cmd: string) => {
      calls.push(cmd);
      const stdout = cmd.startsWith('git show') ? doc : cmd.includes('issue create') ? `https://example.invalid/issues/${++filed}` : '';
      return {stdout, stderr: '', exitCode: 0};
    };
    const runner = new AutomationRunner(root, config, backlogFrom(() => ({features: {}}), config), {stateStore: localStateFor(root, config), gitRunner, gitCapture});
    (runner as unknown as {iteration: {afterMerge(n: number, t: string): void}}).iteration.afterMerge(3, 'issue-7');
    return readFileSync(join(root, '.forger', 'events.jsonl'), 'utf-8').trim().split('\n').map(l => JSON.parse(l));
  }

  test('filing the drafts records a structure_tickets_filed event with the review and the tickets', () => {
    expect(eventsAfterMerge(`## Drafted tickets\n\n${draft('Add the rules', 'enforcement')}`)).toMatchObject([
      {event: 'structure_tickets_filed', ticket: 'issue-7', iteration: 3, filed: [101], reason: 'filed #101 from #7'},
    ]);
  });

  test('the default document path is unchanged', () => {
    for (const structure of [undefined, '{}', '{"review": {"every_merged": 5}}']) {
      const calls: string[] = [];
      eventsAfterMerge('## Drafted tickets\n\nnone\n', structure, calls);
      expect(calls).toContain("git show 'origin/''main'':docs/review-code-structure.md'");
    }
  });

  test('a configured document path is read by the runner, and a bad one is recorded as unfiled', () => {
    const calls: string[] = [];
    eventsAfterMerge('## Drafted tickets\n\nnone\n', '{"review": {"document": "docs/process/review.md"}}', calls);
    expect(calls).toContain("git show 'origin/''main'':docs/process/review.md'");
    expect(eventsAfterMerge('', '{"review": {"document": "../x.md"}}')).toMatchObject([{event: 'structure_tickets_filed', filed: [], unfiled: true}]);
  });

  test('a review with no drafts files nothing and records the event with no tickets', () => {
    expect(eventsAfterMerge('## Drafted tickets\n\nnone\n')).toMatchObject([{event: 'structure_tickets_filed', ticket: 'issue-7', filed: [], reason: '#7 drafted no tickets'}]);
  });
});
