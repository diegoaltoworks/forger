import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, writeFileSync} from 'fs';
import {join} from 'path';

import {loadConfig} from '../config';
import {workerEnv} from '../loop';
import type {CommandRunner} from '../ports';
import {merge} from './merge';
import {project, removeProjects, verifyContext} from './verify-fake.test';

afterEach(removeProjects);

const fail = (): never => {
  throw new Error('offline');
};

/** A root with a passing verdict for the head of pull request 5, which the command merges. */
function passed(): string {
  const root = project();
  const verdicts = join(root, loadConfig(root).paths.verdicts);
  mkdirSync(verdicts, {recursive: true});
  writeFileSync(join(verdicts, 'pr-5-abc.json'), JSON.stringify({pr: 5, head: 'abc', decision: 'pass', entries: []}));
  return root;
}

function gh(answer: (cmd: string) => string | undefined = () => undefined): CommandRunner {
  let state = 'OPEN';
  return cmd => {
    const own = answer(cmd);
    if (own !== undefined) return own;
    if (cmd.startsWith('gh pr merge')) state = 'MERGED';
    if (cmd.includes('--jq .headRefName')) return 'feat/issue-9\n';
    if (cmd.includes('--jq .baseRefName')) return 'main\n';
    if (cmd.includes('--json headRefName,closingIssuesReferences')) return JSON.stringify({headRefName: 'feat/issue-9', closingIssuesReferences: [{number: 10}]});
    return cmd.startsWith('gh pr view 5 --json number') ? JSON.stringify({number: 5, state, headRefOid: 'abc', statusCheckRollup: []}) : '';
  };
}

const tracker = (body: string, exitCode = 0) => () => ({queue: 'local', text: () => ({exitCode, stdout: body}), approvalProof: () => null, moveStatus: () => []});

describe('merge', () => {
  test('without a pull request number it prints the usage', async () => {
    const c = verifyContext({values: {pr: undefined}});
    await merge.run(c.ctx);
    expect([c.err, c.codes]).toEqual([['Usage: merge --pr N [--json] [--timeout S]'], [1]]);
  });

  test('a worker on another engine is refused before anything is read', async () => {
    const c = verifyContext({run: fail, deps: {env: workerEnv('issue-9', 1, '/no/such/engine')}});
    await merge.run(c.ctx);
    expect(c.codes).toEqual([1]);
    expect(c.out).toEqual([]);
  });

  test.each([
    ['the pull request cannot be read', gh(cmd => (cmd.includes('closingIssuesReferences') ? fail() : undefined)), tracker('')],
    ['an issue cannot be read', gh(), tracker('', 1)],
    ['reading an issue throws', gh(), () => ({...tracker('')(), text: fail})],
    ['the ticket says owner reviews and has no approval', gh(), tracker('## Merge\n\nowner reviews\n')],
  ])('holds the pull request for the owner when %s', async (_name, run, of) => {
    const c = verifyContext({root: passed(), run, parts: {tracker: of}});
    await merge.run(c.ctx);
    expect(c.out[0]).toStartWith('PR #5 not merged: ');
    expect(c.codes).toEqual([1]);
  });

  test('a merge by the owner is still a merge when nothing after it can be read or recorded', async () => {
    const run = gh(cmd => (cmd.includes('--jq .headRefName') || cmd.includes('--json url') ? fail() : undefined));
    const store = {appendEvent: fail, readState: () => null, readEvents: () => ''};
    const c = verifyContext({root: passed(), run, parts: {tracker: tracker(''), stateStore: store}});
    await merge.run(c.ctx);
    expect(c.out[0]).toStartWith('PR #5 merged, checks ');
    const said = c.err.join('\n');
    expect(said).toContain('merge: PR #5 merged but the event was not recorded: offline');
    expect(said).toContain('merge: PR #5 merged but its worktree and branch were not cleaned up: offline');
    expect(c.codes).toEqual([]);
  });

  test('--json prints the result and records an owner_merged event', async () => {
    const c = verifyContext({root: passed(), run: gh(), values: {json: true}, parts: {tracker: tracker('')}});
    await merge.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '')).toMatchObject({pr: 5, merged: true});
    expect(c.events.join('')).toContain('owner_merged');
  });
});
