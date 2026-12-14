import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../ports';
import {main} from './main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(tracker: Record<string, unknown>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-ticket-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker}));
  process.chdir(root);
  return root;
}

async function ticket(argv: string[], run: CommandRunner): Promise<{out: string; err: string; code: number}> {
  const out: string[] = [];
  const err: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')));
  try {
    await main(['ticket', ...argv], {run});
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  const code = Number(process.exitCode ?? 0);
  return {out: out.join('\n'), err: err.join('\n'), code};
}

const github: CommandRunner = cmd => {
  if (cmd.includes('issue view 9')) throw new Error('not found');
  if (cmd.includes('--json number')) return '{"number":4}';
  if (cmd.includes('--json title')) return 'The title\n';
  if (cmd.includes('--json labels,body')) return JSON.stringify({labels: [{name: 'P1'}, {name: 'ready'}], body: 'The text.'});
  throw new Error(`unexpected: ${cmd}`);
};

const adf = (text: string) => ({type: 'doc', version: 1, content: [{type: 'paragraph', content: [{type: 'text', text}]}]});
const jira: CommandRunner = cmd => {
  if (cmd.includes('ABC-9')) return 'not found\n404';
  if (cmd.includes('ABC-4')) return `${JSON.stringify({key: 'ABC-4', fields: {summary: 'The title', description: adf('The text.'), labels: ['P1', 'ready'], status: {statusCategory: {key: 'new'}}}})}\n200`;
  throw new Error(`unexpected: ${cmd}`);
};

describe('work ticket', () => {
  test("work ticket prints a ticket's title, labels and text for every kind, and exits 1 for a ticket that does not exist", async () => {
    const cases: Array<[Record<string, unknown>, CommandRunner]> = [
      [{kind: 'github'}, github],
      [{kind: 'local'}, github],
      [{kind: 'jira', jira: {site: 'https://example.invalid', project: 'ABC'}}, jira],
    ];
    for (const [tracker, run] of cases) {
      project(tracker);
      const text = await ticket(['4'], run);
      expect(text.code).toBe(0);
      expect(text.out).toBe('# The title\n\nLabels: P1, ready\n\nThe text.\n');
      const data = await ticket(['4', '--json'], run);
      expect(JSON.parse(data.out)).toEqual({ticket: 4, title: 'The title', labels: ['P1', 'ready'], body: 'The text.'});
      const missing = await ticket(['9'], run);
      expect(missing.code).toBe(1);
      expect(missing.err).toBe('ticket: ticket 9 does not exist');
      expect(missing.out).toBe('');
      process.exitCode = 0;
    }
  });
});

describe('a ticket read through the configured tracker', () => {
  const site = {kind: 'jira', jira: {site: 'https://example.invalid', project: 'ABC'}};
  const heading = (text: string) => ({type: 'heading', attrs: {level: 2}, content: [{type: 'text', text}]});
  const paragraph = (text: string) => ({type: 'paragraph', content: [{type: 'text', text}]});
  const tasks = (...items: string[]) => ({type: 'taskList', content: items.map(text => ({type: 'taskItem', attrs: {state: 'TODO'}, content: [{type: 'text', text}]}))});
  const description = {type: 'doc', version: 1, content: [heading('Acceptance'), tasks('one', 'two'), heading('Merge'), paragraph('owner reviews')]};
  /** Jira answers for ABC-4; GitHub has an unrelated issue 4 with no criteria that says when green. */
  function trackers(calls: string[]): CommandRunner {
    return cmd => {
      calls.push(cmd);
      if (cmd.includes('ABC-4')) return `${JSON.stringify({key: 'ABC-4', fields: {summary: 'The title', description, labels: ['P1'], status: {statusCategory: {key: 'new'}}}})}\n200`;
      if (cmd.startsWith('gh issue')) return JSON.stringify({labels: [], body: '## Merge\n\nwhen green\n'});
      if (cmd.includes('--json headRefName,closingIssuesReferences')) return JSON.stringify({headRefName: 'feat/issue-4', closingIssuesReferences: []});
      if (cmd.includes('rev-parse --is-inside-work-tree')) return 'true';
      if (cmd.startsWith('git diff --name-only')) return 'src/a.ts\n';
      if (cmd.startsWith('git ')) return '';
      throw new Error(`unexpected: ${cmd}`);
    };
  }
  async function quietly(argv: string[], run: CommandRunner, env: Record<string, string | undefined> = {}): Promise<{out: string; err: string; code: number}> {
    const out: string[] = [];
    const err: string[] = [];
    const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
    const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')));
    try {
      await main(argv, {run, env});
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
    const code = Number(process.exitCode ?? 0);
    process.exitCode = 0;
    return {out: out.join('\n'), err: err.join('\n'), code};
  }
  const asked = (calls: string[]) => ({jira: calls.some(c => c.includes('ABC-4')), github: calls.some(c => c.startsWith('gh issue'))});

  test("merge reads the pull request's ticket from the configured tracker", async () => {
    project(site);
    const calls: string[] = [];
    const r = await quietly(['merge', '--pr', '12', '--json'], trackers(calls));
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out).reason).toContain('owner reviews');
    expect(asked(calls)).toEqual({jira: true, github: false});
  });

  test('the ticket check, the contract and the pipeline read a ticket from the configured tracker', async () => {
    const root = project(site);
    const check: string[] = [];
    const ticket = await quietly(['check', 'ticket', '4', '--json'], trackers(check));
    expect(ticket.err).not.toContain('could not read issue');
    expect(asked(check)).toEqual({jira: true, github: false});

    const contract: string[] = [];
    writeFileSync(join(root, 'v.json'), JSON.stringify([{criterion: 'c1', verdict: 'met', evidence: [{kind: 'command', ref: 'bun test'}]}]));
    const verdict = await quietly(['contract', '--slot', 'verify', '--file', 'v.json', '--issue', '4', '--json'], trackers(contract));
    expect(JSON.parse(verdict.out).problems).toEqual(['missing criterion c2: two']);
    expect(asked(contract)).toEqual({jira: true, github: false});

    const pipeline: string[] = [];
    const plan = await quietly(['pipeline', '--issue', '4', '--json'], trackers(pipeline));
    expect(plan.err).toBe('');
    expect(asked(pipeline)).toEqual({jira: true, github: false});
  });

  test('pipeline refuses --mermaid with --json', async () => {
    project(site);
    const r = await quietly(['pipeline', '--mermaid', '--json'], trackers([]));
    expect(r.err).toContain('--mermaid and --json');
    expect(r.out).toBe('');
  });
});
