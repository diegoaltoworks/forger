import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, writeFileSync} from 'fs';
import {join} from 'path';

import {loadConfig} from '../config';
import {eventLine, terminalEvent} from '../loop';
import type {CommandRunner} from '../ports';
import {openPrPorts, recover} from './recover';
import {fakeGh, project, removeProjects, verifierSaying, verifyContext} from './verify-fake.test';

afterEach(removeProjects);

const fail = (): never => {
  throw new Error('offline');
};

const failed = {__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/o/r/actions/runs/1/job/2'};
const view = (rollup: unknown[]) => JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'abc', headRefName: 'feat/issue-9', baseRefName: 'main', statusCheckRollup: rollup});

describe('the ports to an open pull request', () => {
  const found = (run: CommandRunner) => openPrPorts(verifyContext({run}).ctx).find('issue-9');

  test('finds the pull request with the log of each failing check', () => {
    const run: CommandRunner = cmd => {
      if (cmd.startsWith('gh pr list')) return JSON.stringify([{number: 5, author: {login: 'bot'}}]);
      if (cmd.startsWith('gh pr view')) return view([failed]);
      if (cmd.startsWith('gh run view')) return 'gates\tstep\t2000-01-01T00:00:00Z it broke\n';
      return '';
    };
    expect(found(run)).toMatchObject({number: 5, author: 'bot', checks: 'failure', failing_checks: ['gates'], failing_logs: [{name: 'gates'}]});
  });

  test('finds none when there is none or gh cannot say', () => {
    expect(found(() => '[]')).toBeNull();
    expect(found(fail)).toBeNull();
    expect(openPrPorts(verifyContext({run: fail}).ctx).loopAccounts()).toEqual([]);
  });

  test('names the account of the loop, updates the branch and reads its new checks', async () => {
    const calls: string[] = [];
    const run = fakeGh(undefined, cmd => {
      calls.push(cmd);
      return cmd.startsWith('gh api user') ? 'bot\n' : undefined;
    });
    const ports = openPrPorts(verifyContext({run, deps: {sleep: async () => {}}}).ctx);
    expect(ports.loopAccounts()).toContain('bot');
    ports.update(5);
    expect(calls.length).toBeGreaterThan(1);
    expect(await ports.newHeadChecks(5, 'other')).not.toBeNull();
  });

  test('verifies and merges with the same rules as the commands', async () => {
    const ports = openPrPorts(verifyContext({deps: {agent: verifierSaying('not_met')}}).ctx);
    expect(await ports.verify(5)).toEqual({decision: 'block', open: ['c1 not_met']});
    const root = project();
    const verdicts = join(root, loadConfig(root).paths.verdicts);
    mkdirSync(verdicts, {recursive: true});
    writeFileSync(join(verdicts, 'pr-5-abc1234.json'), JSON.stringify({pr: 5, head: 'abc1234', decision: 'block', entries: []}));
    const merged = await openPrPorts(verifyContext({root}).ctx).merge(5);
    expect(merged.merged).toBe(false);
    expect(merged.reason).not.toBeNull();
  });

  test('a merge into a base that is not the default branch says when the ticket cannot be closed', async () => {
    const root = project();
    const verdicts = join(root, loadConfig(root).paths.verdicts);
    mkdirSync(verdicts, {recursive: true});
    writeFileSync(join(verdicts, 'pr-5-abc1234.json'), JSON.stringify({pr: 5, head: 'abc1234', decision: 'pass', entries: []}));
    const run = fakeGh(undefined, cmd => {
      if (cmd.startsWith('gh repo view')) return 'trunk\n';
      if (cmd.includes('--json baseRefName,headRefName,url')) return JSON.stringify({baseRefName: 'main', headRefName: 'feat/issue-9'});
      return cmd.startsWith('gh pr view 5 --json number') ? JSON.stringify({number: 5, state: 'MERGED', headRefOid: 'abc1234', statusCheckRollup: []}) : undefined;
    });
    const c = verifyContext({root, run});
    expect(await openPrPorts(c.ctx).merge(5)).toEqual({merged: true, reason: null});
    expect(c.err.join('\n')).toStartWith('PR #5 merged but its ticket was not closed: ');
  });
});

describe('recover', () => {
  async function recovered(event: 'unverified' | 'halted' | null, reason: string, setup: {json?: boolean; verdict?: string; setAsides?: {ticket: string}[]} = {}) {
    const resumed: string[] = [];
    const runner = {
      statusReport: () => ({halted: event !== null}),
      recoverHalt: (detail: string) => void resumed.push(detail),
      haltTexts: () => [reason],
      setAsides: () => setup.setAsides ?? [],
    };
    const calls: string[] = [];
    const run = fakeGh(undefined, cmd => {
      calls.push(cmd);
      return cmd.startsWith('gh issue create') ? 'https://example.invalid/issues/1\n' : undefined;
    });
    const line = event === null ? '' : eventLine(terminalEvent(event, 0, null, reason));
    const c = verifyContext({
      run,
      values: {json: setup.json},
      deps: {agent: verifierSaying(setup.verdict ?? 'met')},
      parts: {runner, stateStore: {readEvents: () => line, readState: () => null, appendEvent: () => {}}},
    });
    await recover.run(c.ctx);
    return {...c, resumed, calls};
  }

  test('says so when no halt is standing', async () => {
    const r = await recovered(null, '', {json: true});
    expect(JSON.parse(r.out[0] ?? '')).toMatchObject({recovered: false, kind: 'none'});
    expect(r.codes).toEqual([]);
  });

  test('a merged head that passes resumes the loop', async () => {
    const r = await recovered('unverified', 'PR #5 merged unverified');
    expect(r.resumed).toEqual(['PR #5 verified after the merge: pass']);
    expect(r.codes).toEqual([]);
  });

  test('a merged head that blocks keeps the HALT, files the revert and exits 1', async () => {
    const r = await recovered('unverified', 'PR #5 merged unverified', {verdict: 'not_met'});
    expect(r.resumed).toEqual([]);
    expect(r.calls.some(c => c.startsWith('gh issue create'))).toBe(true);
    expect(r.codes).toEqual([1]);
  });

  test('a set-aside halt and a nothing-merged halt read the tracker', async () => {
    const aside = await recovered('halted', 'Set aside 2 tickets in a row for shared causes, with no merge between them.\n- issue-1 (shared): the checks failed', {setAsides: [{ticket: 'issue-1'}]});
    expect(aside.out[0]).toContain('issue-1');
    expect(aside.resumed).toEqual([]);
    const nothing = await recovered('halted', '"issue-9" reads completed in the backlog but nothing merged');
    expect(nothing.out[0]).toContain('issue-9');
    expect(nothing.codes).toEqual([1]);
  });
});
