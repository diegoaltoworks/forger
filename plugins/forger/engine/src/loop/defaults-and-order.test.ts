/** What the loop does when a caller leaves a wait or a callback to its default, and the order of what it lists. */

import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {Tracker} from '../ports';
import {githubTracker} from '../tracker';
import {approvalProved} from './approval/proof';
import {APPROVAL_ENTRY} from './owner-review';
import {haltClearCounts} from './halt-clear';
import {statusBody} from './halt-label';
import {handedOver} from './handover';
import {Logger} from './logger';
import {mergePr} from './merge';
import {beforeWorker} from './open-pr/finish';
import {waitForNewHead} from './open-pr/update';
import {terminalEvent} from './events';
import {splitPhases} from './phases/split';
import {fileStructureReview} from './reviews/structure-review-io';
import {defaultState} from './state';
import type {VerdictRecord} from './verify-input';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'forger-defaults-'));
  dirs.push(d);
  return d;
}

describe('a wait left to its default', () => {
  test('merge polls again until the checks of the pull request conclude', async () => {
    let reads = 0;
    const result = await mergePr(
      cmd => {
        if (cmd.startsWith('gh pr view 9 --json number,state')) {
          reads++;
          return JSON.stringify({number: 9, headRefOid: 'abc', state: 'OPEN', mergedAt: null, statusCheckRollup: [{__typename: 'CheckRun', name: 'gates', status: 'IN_PROGRESS', conclusion: ''}]});
        }
        return cmd.includes('.github/workflows') ? '.github/workflows/ci.yml' : '';
      },
      {pr: 9, baseBranch: 'main', verdictsDir: tmp(), timeoutMs: 2, pollMs: 1}
    );
    expect(result.merged).toBe(false);
    expect(reads).toBeGreaterThan(1);
  });

  test('the wait for an updated head ends as pending at its limit', async () => {
    let reads = 0;
    expect(await waitForNewHead(() => (reads++, null), 'old', {timeoutMs: 2, pollMs: 1})).toEqual({checks: 'pending', failing_checks: []});
    expect(reads).toBe(3);
  });
});

describe('a callback left to its default', () => {
  test('a pull request is updated and merged with nobody told of the update', async () => {
    const result = await beforeWorker('the_ticket', false, {
      find: () => ({number: 75, author: 'loop', checks: 'success', failing_checks: [], behind: true, conflicting: false}),
      loopAccounts: () => ['loop'],
      update: () => ({updated: true, from: 'old'}),
      newHeadChecks: async () => ({checks: 'success', failing_checks: []}),
      verify: async () => ({decision: 'pass', open: []}),
      merge: async () => ({merged: true, reason: null}),
    });
    expect(result).toEqual({merged: true, pr: 75});
  });

  test('a logger with no printer writes to the console and to its file', () => {
    const print = spyOn(console, 'log').mockImplementation(() => {});
    try {
      new Logger(join(tmp(), 'work.log')).log('INFO', 'started');
      expect(print.mock.calls[0]?.[0]).toContain('[INFO]');
    } finally {
      print.mockRestore();
    }
  });

  test('a structure review held by open tickets files nothing when no one listens for the hold', () => {
    const root = tmp();
    mkdirSync(join(root, '.forger'));
    writeFileSync(join(root, '.forger/structure.json'), JSON.stringify({review: {every_merged: 1, warnings_over: 0}}));
    const writes: unknown[] = [];
    const tracker = {
      ...githubTracker(() => '[]'),
      ticketFacts: (numbers: number[]) => new Map(numbers.map(n => [n, {closed: false, mergedPr: null}])),
      apply: (w: unknown) => (writes.push(w), ''),
    } as unknown as Tracker;
    const events = [
      terminalEvent('structure_review_filed', 1, null, 'due'),
      {...terminalEvent('structure_tickets_filed', 1, null, null), filed: [11]},
      terminalEvent('merged', 2, 'issue-1', null),
    ];
    expect(fileStructureReview(root, tracker, 'ready-for-agent', events.map(e => JSON.stringify(e)).join('\n') + '\n', 'template\n')).toBeNull();
    expect(writes).toEqual([]);
  });
});

describe('the order of what is listed', () => {
  test('an old-form approval is written by whoever saved the earliest edit that holds its line', () => {
    const body = `## Decisions\n\n- 2026-01-01, owner: ${APPROVAL_ENTRY}\n`;
    const edits = [
      {text: body, author: 'stranger', at: '2026-02-01'},
      {text: body, author: 'owner', at: '2026-01-01'},
    ];
    expect(approvalProved({body, edits, comments: [], owners: ['owner']})).toBe(true);
  });

  test('halt clear reasons are listed most frequent first, then by name', () => {
    const clear = (reason: string) => ({...terminalEvent('halt_cleared', 1, null, null), not_a_defect: reason});
    expect(haltClearCounts(['b', 'a', 'c', 'c'].map(clear)).reasons.map(r => r.reason)).toEqual(['c', 'a', 'b']);
  });

  test('the status names every ticket in flight', () => {
    const run = {pid: null, session_id: 's', snapshot: null, started_at: 'now'};
    const state = {...defaultState(), in_flight: [{...run, ticket: 'issue-1'}, {...run, ticket: null}]};
    expect(statusBody(state, false, new Date('2026-01-01T00:00:00Z'))).toContain('issue-1, no ticket');
  });

  test('handed-over pull requests are listed by number', () => {
    const rec = (pr: number): VerdictRecord => ({pr, head: 'h', ticket: 'issue-9', verifier: 'm', decision: 'block', entries: [{criterion: 'c1', verdict: 'not_met', evidence: []}], problems: [], at: '2026-01-01T00:00:00Z'});
    expect(handedOver([rec(8), rec(3)], 1).map(h => h.pr)).toEqual([3, 8]);
  });

  test('the merge phase starts at the last verdict that passed before the merge', () => {
    const phases = splitPhases({start: 0, end: 100_000, pushed: 10_000, checked: null, merged: 90_000, verifies: [{from: 20_000, to: 30_000, pass: true}, {from: 50_000, to: 60_000, pass: true}]});
    expect(phases.merge).toBe(30);
  });
});
