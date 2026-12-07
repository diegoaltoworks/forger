import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {localStateFor} from '../../adapters';
import {backlogFrom, type BacklogData} from '../../backlog';
import {mergeConfig} from '../../config';
import {eventLine, parseAllEvents, terminalEvent, type EventKind} from '../events';
import {AutomationRunner} from '../runner';
import {answeredEvent, markAnswered} from './answered';
import {avoidedFootprints, type SetAsideEntry} from './track';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const event = (kind: EventKind, ticket: string) => terminalEvent(kind, 1, ticket, null);
const entry: SetAsideEntry = {ticket: 'issue-5', reason: 'needs a key', iteration: 1, footprint: {paths: ['src/a.ts'], modules: []}};

describe('markAnswered', () => {
  test('an answer after the set-aside stops the ticket being avoided', () => {
    const marked = markAnswered([entry], [event('set_aside', 'issue-5'), event('answered', 'issue-5')]);
    expect(marked).toEqual([{...entry, answered: true}]);
    expect(avoidedFootprints(marked!)).toEqual([]);
  });

  test('nothing changes with no answer, or with one older than the set-aside', () => {
    expect(markAnswered([entry], [event('set_aside', 'issue-5'), event('answered', 'issue-6')])).toBeNull();
    expect(markAnswered([entry], [event('set_aside', 'issue-5'), event('answered', 'issue-5'), event('set_aside', 'issue-5')])).toBeNull();
  });
});

describe('answeredEvent', () => {
  test('names the ticket as it was set aside, and is null for a ticket never set aside', () => {
    const events = [event('set_aside', 'issue-5')];
    expect(answeredEvent(events, 5, 'use the key', new Date(0))).toEqual(expect.objectContaining({event: 'answered', ticket: 'issue-5', reason: 'use the key'}));
    expect(answeredEvent(events, 6, 'go', new Date(0))).toBeNull();
  });
});

const ticket = (priority: string, path: string) => ({priority, status: 'not_started', depends_on: [] as string[], body: `## Acceptance\n- [ ] \`bun run check\` exits 0\n\n## Knock-on\n\n\`${path}\`\n`});

/** A runner whose workers all stop; `answer` does what `decide` does to a set-aside ticket. */
function scene(tickets: Record<string, ReturnType<typeof ticket>>, hooks: {run?: (call: number, answer: () => void) => void; pause?: (answer: () => void) => void}, parallelism = 1) {
  const root = mkdtempSync(join(tmpdir(), 'forger-answered-'));
  dirs.push(root);
  const config = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent'}, parallelism, limits: {maxStallIterations: 50, maxSetAside: 50}});
  const stateStore = localStateFor(root, config);
  const data = {features: tickets};
  let answers = 0;
  /** Answers issue-5 once, as soon as it has been set aside. */
  const answer = (): void => {
    const now = new Date();
    const answered = answeredEvent(parseAllEvents(stateStore.readEvents()), 5, 'use the key', now);
    if (answered === null || answers++ > 0) return;
    tickets['issue-5']!.status = 'not_started';
    stateStore.appendEvent(eventLine(answered), now);
  };
  let calls = 0;
  const runner = new AutomationRunner(root, config, backlogFrom(() => structuredClone(data) as unknown as BacklogData, config), {
    stateStore,
    agent: {run: async () => {
      hooks.run?.(++calls, answer);
      return {exitCode: 0, signal: null, output: '<process>stop</process> needs a key', timedOut: false};
    }},
    gitRunner: cmd => {
      const labelled = /^gh issue edit (\d+) --add-label 'needs-human'/.exec(cmd);
      if (labelled) tickets[`issue-${labelled[1]}`]!.status = 'needs_human';
      return '';
    },
    sandbox: {prepare: o => ({ok: true, ticket: o.ticket, path: root}), cleanup: () => null},
    sleep: async () => hooks.pause?.(answer),
  });
  const picked = (): (string | null)[] => parseAllEvents(stateStore.readEvents()).filter(e => e.event === 'picked').map(e => e.ticket);
  return {runner, picked};
}

describe('a set-aside ticket the owner answers while the engine runs', () => {
  const two = () => ({'issue-5': ticket('P1', 'src/a.ts'), 'issue-7': ticket('P2', 'other/c.ts')});

  test('a ticket set aside and then answered during a continuous run is picked by the next iteration', async () => {
    const {runner, picked} = scene({...two(), 'issue-8': ticket('P3', 'third/d.ts')}, {run: (call, answer) => call === 2 && answer()});
    await runner.run(1, true);
    expect(picked().slice(0, 4)).toEqual(['issue-5', 'issue-7', 'issue-5', 'issue-8']);
  });

  const held = () => ({'issue-5': ticket('P1', 'src/a.ts'), 'issue-6': {...ticket('P1', 'next/b.ts'), depends_on: ['issue-5']}});

  test('the engine does not end as nothing workable while an answered ticket is workable', async () => {
    const {runner, picked} = scene(held(), {pause: answer => answer()});
    await runner.run(1, true);
    expect(picked()).toEqual(['issue-5', 'issue-5']);
  });

  test('a ticket set aside again after its answer is avoided again', async () => {
    const {runner, picked} = scene(two(), {run: (call, answer) => call === 2 && answer()});
    await runner.run(1, true);
    expect(picked()).toEqual(['issue-5', 'issue-7', 'issue-5']);
  });

  test('workers side by side also take an answered ticket again', async () => {
    const {runner, picked} = scene(held(), {pause: answer => answer()}, 2);
    await runner.run(1, true);
    expect(picked()).toEqual(['issue-5', 'issue-5']);
  });
});
