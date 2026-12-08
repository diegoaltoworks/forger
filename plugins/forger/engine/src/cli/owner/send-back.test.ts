import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {effectiveMergeMode} from '../../loop';
import type {CommandRunner} from '../../ports';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const OWNER_TICKET = '## Merge\n\nowner reviews: a judgement call\n';
const OPEN = {state: 'OPEN', headRefName: 'feat/issue-7', headRefOid: 'abc123'};

async function sendBack(argv: string[], over: {pr?: object; body?: string; kind?: string} = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-send-back-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: over.kind ?? 'github'}}));
  process.chdir(root);
  const commands: string[] = [];
  const run: CommandRunner = cmd => {
    commands.push(cmd);
    if (cmd.startsWith('gh pr view')) return JSON.stringify(over.pr ?? OPEN);
    if (cmd.startsWith('gh issue view')) return over.body ?? OWNER_TICKET;
    if (cmd.startsWith('gh api user')) return 'the-owner\n';
    return '';
  };
  const log = spyOn(console, 'log').mockImplementation(() => {});
  const err = spyOn(console, 'error').mockImplementation(() => {});
  let errors = '';
  try {
    await main(['send-back', ...argv], {run});
  } finally {
    errors = err.mock.calls.join('\n');
    log.mockRestore();
    err.mockRestore();
  }
  const file = join(root, '.forger', 'events.jsonl');
  const events = existsSync(file) ? readFileSync(file, 'utf-8').trim().split('\n').map(l => JSON.parse(l)) : [];
  const writes = commands.filter(c => /^gh (issue|pr) (edit|comment)/.test(c));
  return {events, writes, errors, exit: process.exitCode};
}

describe('send-back', () => {
  test('send-back removes owner-review and records a sent_back event with the reason', async () => {
    const r = await sendBack(['--pr', '12', 'it conflicts with main']);
    expect(r.events).toEqual([expect.objectContaining({event: 'sent_back', ticket: 'issue-7', reason: 'PR #12: it conflicts with main', head: 'abc123'})]);
    expect(r.writes).toContain("gh issue edit 7 --remove-label 'owner-review'");
    expect(r.writes).toContain('gh pr edit 12 --remove-label owner-review');
    expect(r.writes.some(c => c.startsWith('gh pr comment 12') && c.includes('it conflicts with main'))).toBe(true);
  });

  test('send-back withdraws an approval given ahead of time, and a later approval stands again', async () => {
    const approved = `${OWNER_TICKET}\n## Decisions\n\n- 2030-01-01, the-owner: approved\n`;
    const r = await sendBack(['--pr', '12', 'not like this'], {body: approved});
    expect(r.writes.some(c => c.startsWith('gh issue edit 7 --body') && c.includes(', the-owner: approval withdrawn'))).toBe(true);
    const withdrawn = `${approved}- 2030-01-02, the-owner: approval withdrawn\n`;
    expect(effectiveMergeMode(withdrawn)).toBe('owner reviews');
    expect(effectiveMergeMode(`${withdrawn}- 2030-01-03, the-owner: approved\n`)).toBe('when green');
  });

  test('send-back refuses a ticket that does not say owner reviews', async () => {
    const r = await sendBack(['--pr', '12', 'again'], {body: '## Merge\n\nwhen green\n'});
    expect(r.errors).toContain('owner reviews');
    expect(r.exit).toBe(1);
    expect(r.events).toEqual([]);
    expect(r.writes).toEqual([]);
  });

  test('send-back refuses a pull request that is not open', async () => {
    const r = await sendBack(['--pr', '12', 'again'], {pr: {...OPEN, state: 'MERGED'}});
    expect(r.errors).toContain('not open');
    expect(r.exit).toBe(1);
    expect(r.events).toEqual([]);
    expect(r.writes).toEqual([]);
  });

  test('send-back refuses a branch that names no ticket, a missing reason and a file backlog', async () => {
    for (const [argv, over] of [
      [['--pr', '12', 'why'], {pr: {...OPEN, headRefName: 'fix/typo'}}],
      [['--pr', '12'], {}],
      [['why'], {}],
      [['--pr', '12', 'why'], {kind: 'local'}],
    ] as const) {
      const r = await sendBack([...argv], over);
      expect(r.exit).toBe(1);
      expect(r.events).toEqual([]);
      expect(r.writes).toEqual([]);
      process.exitCode = 0;
    }
  });
});
