import {describe, expect, test} from 'bun:test';

import {terminalEvent, type EventKind, type GreenPr} from '../../loop';
import {greenPrs, sentBackOf, waitsForWorker} from '../../loop';
import {failedStepItem, planTick, setAsideItems, unfiledDraftItems, waitingItems, type TickFacts} from './tick';

const quiet: TickFacts = {plan: {action: 'attach', reason: 'a runner is alive'}, engineDied: false, halt: null, waiting: []};
const ready: TickFacts = {...quiet, plan: {action: 'start', reason: '2 ticket(s) remain'}};
const SET_ASIDE = 'Set aside 3 tickets in a row: issue-1, issue-2, issue-3';

function halted(kind: EventKind, reason: string, revertFiled = false): TickFacts {
  return {...quiet, plan: {action: 'surface_halt', reason}, halt: {event: terminalEvent(kind, 3, 'issue-7', reason), reason, revertFiled}};
}

describe('one tick of the supervisor', () => {
  test('a loop with ready tickets and no engine gets a start step', () => {
    expect(planTick(ready)).toEqual([{step: 'start'}]);
  });

  test('the supervisor does not start an engine while the remote is unreachable', () => {
    const anomaly = 'remote_unreachable: git cannot reach ssh://github.com/acme/app.git: ERROR: Repository not found.';
    const steps = planTick({...ready, plan: {action: 'nothing_to_do', reason: 'git cannot reach the remote', anomalies: [anomaly]}, engineDied: true});
    expect(steps).toEqual([{step: 'queue', item: {kind: 'remote_unreachable', ticket: null, text: anomaly}}]);
  });

  test('a loop whose engine died without a halt gets a restart step', () => {
    expect(planTick({...ready, engineDied: true})).toEqual([{step: 'restart'}]);
  });

  test('a halt whose recovery is known gets a recover step, and any other halt is queued for the owner', () => {
    expect(planTick(halted('unverified', 'PR #4 merged with no verdict'))).toEqual([{step: 'recover'}]);
    expect(planTick(halted('halted', SET_ASIDE))).toEqual([{step: 'recover'}]);
    for (const [event, kind] of [['merged_red', 'halt'], ['stalled', 'halt'], ['halted', 'halt'], ['timed_out', 'timeout']] as const) {
      const [step, ...rest] = planTick(halted(event, 'something broke'));
      expect(rest).toEqual([]);
      expect(step).toMatchObject({step: 'queue', item: {kind, ticket: 'issue-7'}});
    }
  });

  test('a halt with no event, no PR to verify or a revert ticket already filed is queued', () => {
    const unnamed: TickFacts = {...quiet, halt: {event: null, reason: 'stop', revertFiled: false}};
    for (const facts of [unnamed, halted('unverified', 'no number'), halted('unverified', 'PR #4 merged', true)]) {
      expect(planTick(facts).map(s => s.step)).toEqual(['queue']);
    }
  });

  test('a loop with a live engine and nothing waiting gets no step', () => {
    expect(planTick(quiet)).toEqual([]);
    expect(planTick({...quiet, plan: {action: 'nothing_to_do', reason: 'empty'}, engineDied: true})).toEqual([]);
  });

  test('a step the approval table does not allow the supervisor is queued for the owner', () => {
    for (const facts of [ready, {...ready, engineDied: true}, halted('unverified', 'PR #4 merged')]) {
      for (const answer of ['owner', 'never'] as const) {
        const steps = planTick(facts, () => answer);
        expect(steps.map(s => s.step)).toEqual(['queue']);
      }
    }
    const asked: string[] = [];
    planTick(ready, action => (asked.push(action), 'alone'));
    planTick({...ready, engineDied: true}, action => (asked.push(action), 'alone'));
    planTick(halted('unverified', 'PR #4 merged'), action => (asked.push(action), 'alone_and_report'));
    expect(asked).toEqual(['start_runner', 'restart_dead_runner', 'resume_after_known_recovery']);
  });

  test('a failed recover leaves the halt, and a failed start leaves start_failed', () => {
    const facts = halted('unverified', 'PR #4 merged');
    expect(failedStepItem('recover', 'verified block', facts)).toMatchObject({kind: 'halt', ticket: 'issue-7'});
    expect(failedStepItem('start', 'Not starting: hooks', ready)).toMatchObject({kind: 'start_failed', text: 'start failed: Not starting: hooks'});
  });

  test('a ticket set aside in a local backlog becomes a set_aside item', () => {
    expect(setAsideItems([{ticket: 'a', reason: 'gates stayed red\nmore'}])).toEqual([{kind: 'set_aside', ticket: 'a', text: 'gates stayed red'}]);
  });

  test('parked issues and PRs left for review become items of their kinds', () => {
    const items = waitingItems(
      [
        {number: 9, title: 'Nine', labels: ['needs-human']},
        {number: 2, title: 'Two', labels: ['needs-info']},
        {number: 3, title: 'Three', labels: ['needs-triage']},
      ],
      [{number: 12, title: 'feat: x', url: 'u', headRefName: 'feat/issue-5'}],
      new Map([[9, 'gates stayed red\nmore']])
    );
    expect(items).toEqual([
      {kind: 'needs_info', ticket: 'issue-2', text: 'Two'},
      {kind: 'set_aside', ticket: 'issue-9', text: 'Nine: gates stayed red'},
      {kind: 'owner_review', ticket: 'issue-5', text: 'PR #12 feat: x: u'},
    ]);
  });
});

const greenPr = (over: Partial<GreenPr> = {}): GreenPr => ({pr: 7, ticket: 'issue-7', head: 'abc', green_for_seconds: 3600, verdict: 'pass', owner_review: false, ...over});

describe('the green ticket pull requests in a tick', () => {
  test('the supervisor tick merges a green verified ticket pull request it did not pick', () => {
    expect(planTick({...quiet, green: [greenPr()]})).toEqual([{step: 'merge', pr: 7}]);
    expect(planTick({...quiet, green: [greenPr({verdict: null})]})).toEqual([{step: 'verify', pr: 7}, {step: 'merge', pr: 7}]);
  });

  test('a pull request sent back at its head is not merged by the supervisor', () => {
    const events = [{event: 'sent_back', ticket: 'issue-7', reason: 'PR #7: the wording is wrong', head: 'abc'}];
    const listed = {number: 7, headRefName: 'feat/issue-7', headRefOid: 'abc', author: {login: 'loop'}, statusCheckRollup: [{__typename: 'StatusContext', context: 'gates', state: 'SUCCESS'}]};
    for (const verdict of ['pass', null] as const) {
      const green = greenPrs([listed], 0, ['loop'], 'owner-review', () => verdict, [], (ticket, head) => waitsForWorker(sentBackOf(events, ticket), head));
      expect(green).toMatchObject([{pr: 7, sent_back: true}]);
      expect(planTick({...quiet, green})).toEqual([]);
    }
  });

  test('the supervisor tick never merges an owner-review pull request', () => {
    expect(planTick({...quiet, green: [greenPr({owner_review: true}), greenPr({pr: 8, ticket: 'issue-8', owner_review: true, verdict: null})]})).toEqual([]);
  });

  test('a blocked head, a ticket a worker is building and a refusing approval table leave the pull request alone', () => {
    expect(planTick({...quiet, green: [greenPr({verdict: 'block'}), greenPr({pr: 8, verdict: 'unclear'})]})).toEqual([]);
    expect(planTick({...quiet, green: [greenPr()], inFlight: ['issue-7']})).toEqual([]);
    expect(planTick({...quiet, green: [greenPr()]}, () => 'owner')).toEqual([]);
  });
});

describe('the drafts of a merged structure review', () => {
  const stopped = terminalEvent('structure_tickets_filed', 4, 'issue-7', 'filing the drafts of #7 stopped: could not read docs/review.md', new Date(), {filed: [], unfiled: true});

  test('filing that stopped is queued for the owner', () => {
    const items = unfiledDraftItems([stopped, terminalEvent('merged', 5, 'issue-8', null)]);
    expect(items).toMatchObject([{kind: 'drafts_not_filed', ticket: 'issue-7'}]);
    expect(items[0]?.text).toContain('could not read docs/review.md');
    expect(planTick({...quiet, waiting: items})).toEqual([{step: 'queue', item: items[0]!}]);
  });

  test('drafts that were filed, or replaced by a later review, queue nothing', () => {
    expect(unfiledDraftItems([terminalEvent('structure_tickets_filed', 4, 'issue-7', 'filed #9 from #7', new Date(), {filed: [9]})])).toEqual([]);
    expect(unfiledDraftItems([stopped, terminalEvent('structure_review_filed', 9, null, 'due')])).toEqual([]);
  });
});

describe('pull requests that wait for the owner', () => {
  test('are queued in number order, each with its ticket when its branch names one', () => {
    const items = waitingItems([], [{number: 9, title: 'second', url: 'u9', headRefName: 'feat/issue-2'}, {number: 4, title: 'first', url: 'u4'}], new Map());
    expect(items).toEqual([
      {kind: 'owner_review', ticket: null, text: 'PR #4 first: u4'},
      {kind: 'owner_review', ticket: 'issue-2', text: 'PR #9 second: u9'},
    ]);
  });
});
