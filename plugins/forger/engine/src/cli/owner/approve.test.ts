import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {approvedByOwner, approvedMergeReason, approvedMerges, effectiveMergeMode, terminalEvent} from '../../loop';
import type {CommandRunner} from '../../ports';
import {mergedInPeriod} from '../../supervisor';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(kind = 'github'): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-approve-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind}}));
  process.chdir(root);
  return root;
}

const OWNED = '## What\n\nx\n\n## Merge\n\nowner reviews: a judgement\n\n## Decisions\n\nnone\n';

interface Fake {
  body?: string;
  state?: string;
  open?: object[];
  merged?: object[];
  env?: Record<string, string>;
}

async function cli(argv: string[], fake: Fake = {}): Promise<{commands: string[]; out: string; err: string}> {
  const commands: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const run: CommandRunner = cmd => {
    commands.push(cmd);
    if (cmd.includes('--json body')) return fake.body ?? OWNED;
    if (cmd.includes('--json state,')) return JSON.stringify({state: fake.state ?? 'OPEN'});
    if (cmd.includes('--json labels')) return 'ready-for-agent\nowner-review\n';
    if (cmd.startsWith('gh api user')) return 'the-owner\n';
    if (cmd.startsWith('gh issue list')) return '[]';
    if (cmd.startsWith('gh pr list --state open')) return JSON.stringify(fake.open ?? []);
    if (cmd.startsWith('gh pr list --state merged')) return JSON.stringify(fake.merged ?? []);
    return '';
  };
  const log = spyOn(console, 'log').mockImplementation(m => void out.push(String(m)));
  const error = spyOn(console, 'error').mockImplementation(m => void err.push(String(m)));
  try {
    await main(argv, {run, env: fake.env ?? {}});
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {commands, out: out.join('\n'), err: err.join('\n')};
}

const edits = (commands: string[]) => commands.filter(c => c.startsWith('gh issue edit') || c.startsWith('gh pr edit'));
const today = () => new Date().toISOString().slice(0, 10);

describe('approve', () => {
  test('approve writes the approval under Decisions and records an approved event', async () => {
    const root = project();
    const {commands} = await cli(['approve', '7'], {open: [{number: 9, labels: [{name: 'owner-review'}]}]});
    const body = edits(commands).find(c => c.startsWith('gh issue edit 7 --body'));
    expect(body).toContain(`- ${today()}, the-owner: approved`);
    expect(commands.some(c => c.includes('forger:approval'))).toBe(true);
    expect(commands).toContain('gh pr edit 9 --remove-label owner-review');
    expect(edits(commands).some(c => c.includes('--remove-label') && c.startsWith('gh issue edit 7'))).toBe(true);
    const last = JSON.parse(readFileSync(join(root, '.forger', 'events.jsonl'), 'utf-8').trim().split('\n').at(-1) as string);
    expect(last).toEqual(expect.objectContaining({event: 'approved', ticket: 'issue-7', reason: 'by the-owner'}));
  });

  test('approve refuses a ticket that does not say owner reviews', async () => {
    project();
    const {commands, err} = await cli(['approve', '7'], {body: '## What\n\nx\n'});
    expect(err).toContain('does not say "owner reviews"');
    expect(edits(commands)).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  test.each([
    ['a closed ticket', {state: 'CLOSED'}, 'is closed'],
    ['a merged pull request', {merged: [{number: 9}]}, 'already merged'],
    ['a worker', {env: {FORGER_ROLE: 'worker', FORGER_TICKET: 'issue-7'}}, 'a worker never records one'],
  ] as Array<[string, Fake, string]>)('approve refuses %s', async (_, fake, why) => {
    project();
    const {commands, err} = await cli(['approve', '7'], fake);
    expect(err).toContain(why);
    expect(edits(commands)).toEqual([]);
  });

  test('the report leaves an approved pull request out of waiting on you', async () => {
    project('local');
    const open = [{number: 9, title: 'the change', url: 'https://example.test/pull/9', headRefName: 'feat/issue-7'}];
    const waiting = await cli(['report'], {open});
    expect(waiting.out).toContain('PR #9');
    const approved = await cli(['report'], {open, body: `${OWNED}\n- ${today()}, the-owner: approved\n`});
    expect(approved.out).not.toContain('PR #9');
  });

  test('decide does not write the approval entry', async () => {
    project();
    const {commands, err} = await cli(['decide', '7', 'approved']);
    expect(err).toContain('approve 7');
    expect(edits(commands)).toEqual([]);
  });

  test('the report says which merges were approved ahead', () => {
    const events = [terminalEvent('merged', 1, 'issue-7', approvedMergeReason(9))];
    const prs = [9, 10].map(number => ({number, title: 't', mergedAt: '2030-01-01T00:00:00Z'}));
    expect(mergedInPeriod(prs, {since: null, source: 'none'}, approvedMerges(events))).toEqual(['#9 t (approved ahead by you)', '#10 t']);
  });

  test('only a Decisions entry that is the approval and nothing else approves', () => {
    const entry = '- 2030-01-01, the-owner: approved';
    expect(approvedByOwner(`## Decisions\n\n${entry}\n`)).toBe(true);
    expect(approvedByOwner(`## What\n\n${entry}\n`)).toBe(false);
    expect(approvedByOwner(`## Decisions\n\n${entry} the design, not the merge\n`)).toBe(false);
    expect(approvedByOwner(`## Decisions\n\n<!--\n${entry}\n-->\n`)).toBe(false);
    expect(effectiveMergeMode(OWNED)).toBe('owner reviews');
  });
});
