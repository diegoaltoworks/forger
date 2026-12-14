import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {approvalComment} from '../../loop';
import type {CommandRunner} from '../../ports';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(config: object = {tracker: {kind: 'github'}}): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-merge-approval-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify(config));
  process.chdir(root);
}

const OWNED = '## What\n\nx\n\n## Merge\n\nowner reviews: a judgement\n\n## Decisions\n\nnone\n';
const LEGACY = `${OWNED.replace('none\n', '')}- 2026-12-01, the-owner: approved\n`;

interface Fake {
  body?: string;
  comments?: Array<{user: {login: string}; created_at: string; body: string}>;
  edits?: Array<{createdAt: string; editor: {login: string}; diff: string}>;
  branch?: string;
  closing?: number[];
}

async function merge(fake: Fake, env: Record<string, string> = {}): Promise<{commands: string[]; out: string; err: string}> {
  const commands: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const body = fake.body ?? OWNED;
  const run: CommandRunner = cmd => {
    commands.push(cmd);
    if (cmd.includes('--json headRefName,closingIssuesReferences')) {
      return JSON.stringify({headRefName: fake.branch ?? 'feat/issue-7', closingIssuesReferences: (fake.closing ?? []).map(number => ({number}))});
    }
    if (cmd.includes('--json body')) return body;
    if (cmd.startsWith('gh repo view --json owner,name')) return JSON.stringify({owner: {login: 'the-owner'}, name: 'r'});
    if (cmd.startsWith('gh api --paginate --slurp repos/the-owner/r/issues/7/comments')) return JSON.stringify([fake.comments ?? []]);
    if (cmd.startsWith('gh api graphql')) {
      return JSON.stringify({data: {repository: {issue: {author: {login: 'a-reporter'}, createdAt: '2026-11-30T00:00:00Z', body, userContentEdits: {nodes: fake.edits ?? []}}}}});
    }
    return '';
  };
  const log = spyOn(console, 'log').mockImplementation(m => void out.push(String(m)));
  const error = spyOn(console, 'error').mockImplementation(m => void err.push(String(m)));
  try {
    await main(['merge', '--pr', '9', '--json', '--timeout', '0'], {run, env});
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {commands, out: out.join('\n'), err: err.join('\n')};
}

const refusedForOwner = (out: string): boolean => out.includes('"merged":false') && out.includes('owner reviews');
const comment = (login: string, at: string, kind: 'approved' | 'withdrawn') => ({user: {login}, created_at: at, body: approvalComment(kind)});

describe('merge and the owner\'s approval', () => {
  test('merge refuses an owner-review pull request when the environment names no ticket', async () => {
    project();
    const {out, commands} = await merge({}, {});
    expect(commands).toContain('gh pr view 9 --json headRefName,closingIssuesReferences');
    expect(refusedForOwner(out)).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  test('a closing reference to an owner-review issue holds a pull request whose branch names no ticket', async () => {
    project();
    const {out} = await merge({branch: 'some-branch', closing: [7]});
    expect(refusedForOwner(out)).toBe(true);
  });

  test('an approval written by an account that may not approve does not count', async () => {
    project();
    const byOther = await merge({comments: [comment('someone-else', '2026-12-02T00:00:00Z', 'approved')]});
    expect(refusedForOwner(byOther.out)).toBe(true);
    const legacyByOther = await merge({body: LEGACY, edits: [{createdAt: '2026-12-01T00:00:00Z', editor: {login: 'someone-else'}, diff: LEGACY}]});
    expect(refusedForOwner(legacyByOther.out)).toBe(true);
  });

  test('an approval by the owner releases the pull request', async () => {
    project();
    const viaComment = await merge({comments: [comment('the-owner', '2026-12-02T00:00:00Z', 'approved')]});
    expect(refusedForOwner(viaComment.out)).toBe(false);
    const legacy = await merge({body: LEGACY, edits: [{createdAt: '2026-12-01T00:00:00Z', editor: {login: 'the-owner'}, diff: LEGACY}]});
    expect(refusedForOwner(legacy.out)).toBe(false);
  });

  test('an account listed in owners may approve', async () => {
    project({tracker: {kind: 'github'}, owners: ['a-maintainer']});
    const {out} = await merge({comments: [comment('a-maintainer', '2026-12-02T00:00:00Z', 'approved')]});
    expect(refusedForOwner(out)).toBe(false);
  });

  test('a later withdrawal holds the pull request again', async () => {
    project();
    const {out} = await merge({comments: [comment('the-owner', '2026-12-02T00:00:00Z', 'approved'), comment('the-owner', '2026-12-03T00:00:00Z', 'withdrawn')]});
    expect(refusedForOwner(out)).toBe(true);
  });

  test('a ticket marked when green is not held', async () => {
    project();
    const {out, commands} = await merge({body: '## What\n\nx\n'});
    expect(refusedForOwner(out)).toBe(false);
    expect(commands.some(c => c.startsWith('gh api graphql'))).toBe(false);
  });
});
