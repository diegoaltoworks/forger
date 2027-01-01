import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, writeFileSync} from 'fs';
import {join} from 'path';

import {memoryStateStore} from '../../adapters';
import {run} from '../loop';
import {project, removeProjects, verifyContext} from '../verify-fake.test';

afterEach(removeProjects);

const title = process.title;
afterEach(() => {
  process.title = title;
});

function ticketRun(values: Record<string, unknown>, config: Record<string, unknown> = {state: {home: 'branch'}}, end: {endedBy?: string; events?: string[]} = {}, positionals = ['run']) {
  const root = project({allow_unguarded: true, ...config});
  const store = memoryStateStore();
  const tickets: string[] = [];
  const limits: number[][] = [];
  const runner = {
    statusReport: () => ({runner: {alive: false}}),
    endedBy: end.endedBy ?? null,
    runTicket: async (ticket: string, given: {minutes: () => number; killGraceSeconds: number}) => {
      tickets.push(ticket);
      limits.push([given.minutes(), given.killGraceSeconds]);
      for (const event of end.events ?? []) store.appendEvent(JSON.stringify({event, ticket, iteration: 1, reason: null, at: '2030-01-01T00:00:00Z'}), new Date(0));
      mkdirSync(join(root, '.forger', 'output'), {recursive: true});
      writeFileSync(join(root, '.forger', 'output', 'iteration-1.log'), 'log');
      return {iterations: [1, 2], eventsBefore: 0, withOwner: false, notStarted: null};
    },
  };
  const c = verifyContext({
    root,
    run: () => '',
    values: {iterations: '1', ...values},
    deps: {stateStore: store, now: () => 0},
    parts: {positionals, runner, stateStore: store, backlog: {isCompleted: () => false, has: () => true}},
  });
  return {...c, root, tickets, limits};
}

describe('run --ticket', () => {
  test('builds the numbered issue, names the kept log and exits with the code of its end', async () => {
    const c = ticketRun({ticket: '9'}, undefined, {events: ['merged']});
    await run.run(c.ctx);
    expect(c.tickets).toEqual(['issue-9']);
    expect(c.limits).toEqual([[45, 5]]);
    expect(c.out).toEqual([`Iteration log: ${join(c.root, '.forger', 'output', 'iteration-1.log')}`, 'issue-9: merged']);
    expect(c.codes).toEqual([0]);
  });

  test('a held lease has its own code', async () => {
    const c = ticketRun({ticket: 'issue-9'}, undefined, {endedBy: 'lease_held'});
    await run.run(c.ctx);
    expect(c.codes).toEqual([5]);
  });

  test('refuses what cannot run, before the run starts', async () => {
    const cases: [ReturnType<typeof ticketRun>, string][] = [
      [ticketRun({ticket: '9', continuous: true}), '--continuous'],
      [ticketRun({ticket: '9'}, undefined, {}, ['run', '3']), 'iteration count'],
      [ticketRun({ticket: '9'}, {}), 'state.home'],
      [ticketRun({ticket: '9', deadline: 'soon'}), '--deadline must be'],
      [ticketRun({ticket: '9', deadline: '1970-01-01T00:01:00Z'}), 'no time'],
      [ticketRun({ticket: '9'}, {state: {home: 'branch'}, limits: {timeoutMinutes: 90}, credentials: {github: {source: 'app'}}}), 'limits.timeoutMinutes'],
    ];
    for (const [c, words] of cases) {
      await run.run(c.ctx);
      expect(c.err.join('\n')).toContain(words);
      expect([c.codes, c.tickets]).toEqual([[1], []]);
    }
  });
});
