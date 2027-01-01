import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, writeFileSync} from 'fs';
import {join} from 'path';

import {eventLine, terminalEvent} from '../../loop';
import type {CommandRunner} from '../../ports';
import {githubTracker} from '../../tracker';
import {capturing} from '../../ports';
import {BASELINE_MANIFEST} from '../../ui';
import {fakeGh, project, removeProjects, verifyContext} from '../verify-fake.test';
import {approve} from './approve';
import {decide} from './decide';
import {desk} from './desk';
import {sendBack} from './send-back';

afterEach(removeProjects);

const fail = (): never => {
  throw new Error('offline');
};

const OWNED = '## Merge\n\nowner reviews: a judgement\n';

/** An owner command over a fake GitHub; a command matching `broken` fails. */
function owner(positionals: string[], broken: string | null = null, extra: {values?: Record<string, unknown>; parts?: Record<string, unknown>; root?: string} = {}) {
  const run: CommandRunner = fakeGh(undefined, cmd => {
    if (broken !== null && cmd.includes(broken)) return fail();
    if (cmd.includes('--json body')) return OWNED;
    if (cmd.startsWith('gh issue view') && cmd.includes('--json state')) return JSON.stringify({state: 'OPEN'});
    if (cmd.startsWith('gh issue view') && cmd.includes('--json labels')) return 'owner-review\n';
    if (cmd.startsWith('gh issue view')) return OWNED;
    if (cmd.startsWith('gh api user')) return 'the-owner\n';
    if (cmd.startsWith('gh pr view')) return JSON.stringify({state: 'OPEN', headRefName: 'feat/issue-7', headRefOid: 'abc'});
    if (cmd.startsWith('gh pr list') || cmd.startsWith('gh issue list')) return '[]';
    return undefined;
  });
  return verifyContext({
    run,
    ...(extra.root === undefined ? {} : {root: extra.root}),
    values: {pr: '12', ...extra.values},
    parts: {positionals, tracker: () => githubTracker(run, capturing(run)), ...extra.parts},
  });
}

const unwritable = {readEvents: () => '', appendEvent: () => fail()};

describe('approve when a write fails', () => {
  test('a comment that cannot be posted records no approval', async () => {
    const c = owner(['approve', '7'], 'gh issue comment');
    await approve.run(c.ctx);
    expect([c.err, c.codes, c.out]).toEqual([['approve: could not record the approval on #7'], [1], []]);
  });

  test('labels and an event that cannot be written are said, and the approval stands', async () => {
    const c = owner(['approve', '7'], '--remove-label', {parts: {stateStore: unwritable}});
    await approve.run(c.ctx);
    expect(c.err.join('\n')).toContain('could not remove the owner-review label from #7');
    expect(c.err.join('\n')).toContain('but the event was not written: offline');
    expect(c.out).toEqual(['Approved #7. The engine merges its pull request once it is green and verified.']);
  });

  test('a label read that fails counts as not released', async () => {
    const c = owner(['approve', '7'], '--json labels', {values: {json: true}});
    await approve.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '')).toEqual({issue: 7, approved_by: 'the-owner', released: false});
  });
});

describe('decide when the event cannot be written', () => {
  test('says a running engine will not see the ticket come back', async () => {
    const aside = eventLine(terminalEvent('set_aside', 1, 'issue-7', 'needs a key'));
    const c = owner(['decide', '7', 'use it'], null, {parts: {stateStore: {readEvents: () => aside, appendEvent: () => fail()}, runner: {}}});
    await decide.run(c.ctx);
    expect(c.err.join('\n')).toContain('a running engine will not see it until it restarts: offline');
    expect(c.out[0]).toContain('It is back in the queue.');
  });
});

describe('the desk when a source cannot be read', () => {
  test('lists the unreadable baselines and tracker as items', async () => {
    const root = project();
    mkdirSync(join(root, BASELINE_MANIFEST, '..'), {recursive: true});
    writeFileSync(join(root, BASELINE_MANIFEST), '{}');
    const c = owner(['desk'], 'gh issue list', {
      root,
      values: {json: true},
      parts: {
        runner: {statusReport: () => ({halted: false, in_flight: [], runner: {pid: null, alive: false}})},
        backlog: {report: () => ({anomalies: []}), blocked: () => []},
        stateStore: {readEvents: () => '', readState: () => null, readLease: () => null},
      },
    });
    await desk.run(c.ctx);
    const text = c.out[0] ?? '';
    expect(text).toContain('The screenshot baselines could not be read');
    expect(text).toContain('The open issues with no label could not be read');
  });
});

describe('send-back when a step fails', () => {
  const send = async (broken: string) => {
    const c = owner(['send-back', 'it conflicts'], broken);
    await sendBack.run(c.ctx);
    return c;
  };

  test('a pull request that cannot be read is refused', async () => {
    const c = await send('gh pr view');
    expect([c.err, c.codes]).toEqual([['send-back: PR #12 cannot be read'], [1]]);
  });

  test('an approval that cannot be withdrawn stops before the labels', async () => {
    const c = await send('gh issue comment');
    expect([c.err, c.codes]).toEqual([['send-back: could not withdraw the approval on #7; run it again'], [1]]);
  });

  test('a label that cannot be removed from the ticket stops there', async () => {
    const c = await send('gh issue edit');
    expect(c.err).toEqual(['send-back: could not remove owner-review from #7; run it again']);
  });

  test('a pull request step that fails is left for the owner to run', async () => {
    const c = await send('gh pr comment');
    expect(c.err.join('\n')).toContain('run it yourself: gh pr comment 12');
    expect(c.out[0]).toStartWith('PR #12 is back with the loop');
  });
});
