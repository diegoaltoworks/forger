import {describe, expect, test} from 'bun:test';

import {mergeConfig} from '../../config';
import {terminalEvent} from '../events';
import {defaultState} from '../state';
import {lastMergeOf, statusBody, type StatusFacts} from './body';
import {ticketLink} from './link';

const github = mergeConfig({tracker: {kind: 'github'}});
const facts = (over: Partial<StatusFacts> = {}): StatusFacts => ({state: defaultState(), halted: false, lastMerge: null, nextCheck: null, link: t => ticketLink(github, t), ...over});
const run = {pid: null, session_id: 's', snapshot: null, started_at: 'now'};
const busy = {...defaultState(), in_flight: [{...run, ticket: 'issue-1'}, {...run, ticket: null}]};

describe('statusBody', () => {
  test('a loop with no run says that it is idle and how to halt it', () => {
    const body = statusBody(facts());
    expect(body).toContain('- Loop: idle\n');
    expect(body).toContain('- In flight: none\n');
    expect(body).toContain('- Last merge: none yet\n');
    expect(body).toContain('Add the `halted` label');
    expect(body).not.toContain('Next check');
  });

  test('halted says how to resume and shows the last error', () => {
    const body = statusBody(facts({state: {...defaultState(), last_error: 'boom'}, halted: true, nextCheck: {at: null}}));
    expect(body).toContain('Loop: halted');
    expect(body).toContain('Last error: boom');
    expect(body).toContain('Remove the `halted` label to resume');
    expect(body).not.toContain('Next check');
  });

  test('the status names every ticket in flight', () => {
    const body = statusBody(facts({state: busy, nextCheck: {at: null}}));
    expect(body).toContain('- Loop: running\n');
    expect(body).toContain('- In flight: #1, no ticket\n');
    expect(body).not.toContain('Next check');
  });

  test('the next check is a time, a time that repeats, or none', () => {
    const at = '2030-01-01T00:05:00.000Z';
    expect(statusBody(facts({nextCheck: {at}}))).toContain(`- Next check: ${at}\n`);
    expect(statusBody(facts({nextCheck: {at, everySeconds: 300}}))).toContain(`- Next check: ${at}, then every 300 seconds\n`);
    expect(statusBody(facts({nextCheck: {at: null}}))).toContain('- Next check: none until an engine is started');
  });

  test('a merge with no known ticket says so', () => {
    expect(statusBody(facts({lastMerge: {ticket: null, at: 'T'}}))).toContain('- Last merge: no ticket, T\n');
  });
});

describe('the last merge', () => {
  const at = (minute: number) => new Date(Date.UTC(2030, 0, 1, 0, minute));
  const merged = [terminalEvent('merged', 1, 'issue-1', null, at(1)), terminalEvent('owner_merged', 0, 'issue-2', 'PR #9', at(2)), terminalEvent('picked', 2, 'issue-3', null, at(3))];

  test('is the newest merge event, by the engine or by hand', () => {
    expect(lastMergeOf(defaultState(), merged)).toEqual({ticket: 'issue-2', at: at(2).toISOString()});
    expect(lastMergeOf(defaultState(), [])).toBeNull();
  });

  test('is the newest completion when the owner merged on the code host', () => {
    const state = {...defaultState(), completed_tasks: ['issue-1', 'issue-4'], last_completed_at: at(5).toISOString()};
    expect(lastMergeOf(state, merged)).toEqual({ticket: 'issue-4', at: at(5).toISOString()});
    expect(lastMergeOf({...state, completed_tasks: []}, [])).toEqual({ticket: null, at: at(5).toISOString()});
    expect(lastMergeOf({...state, last_completed_at: at(0).toISOString()}, merged)?.ticket).toBe('issue-2');
  });
});

describe('ticketLink', () => {
  test('a GitHub number links itself, a Jira key carries its address, and another name stays', () => {
    const jira = mergeConfig({tracker: {kind: 'jira', jira: {site: 'https://x.atlassian.net/', project: 'AB'}}});
    expect(ticketLink(github, 'issue-12')).toBe('#12');
    expect(ticketLink(jira, 'issue-12')).toBe('[AB-12](https://x.atlassian.net/browse/AB-12)');
    expect(ticketLink(github, 'a_ticket')).toBe('a_ticket');
  });
});
