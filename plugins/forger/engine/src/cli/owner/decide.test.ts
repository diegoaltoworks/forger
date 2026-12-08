import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(haltedTicket: string | null): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-decide-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'github'}}));
  if (haltedTicket !== null) {
    writeFileSync(join(root, '.forger', 'HALT'), 'boom');
    const e = {event: 'halted', at: '2030-01-01T00:00:00.000Z', iteration: 1, ticket: haltedTicket, reason: 'boom'};
    writeFileSync(join(root, '.forger', 'events.jsonl'), `${JSON.stringify(e)}\n`);
  }
  process.chdir(root);
  return root;
}

const events = (root: string) => readFileSync(join(root, '.forger', 'events.jsonl'), 'utf-8').trim().split('\n').map(l => JSON.parse(l));

async function decide(argv: string[], body: string): Promise<{edited: string | null}> {
  let edited: string | null = null;
  const run: CommandRunner = cmd => {
    if (cmd.startsWith('gh issue view')) return body;
    if (cmd.startsWith('gh api user')) return 'the-owner\n';
    if (cmd.startsWith('gh issue edit')) {
      edited = cmd;
      return '';
    }
    return '';
  };
  const log = spyOn(console, 'log').mockImplementation(() => {});
  try {
    await main(['decide', ...argv], {run});
  } finally {
    log.mockRestore();
  }
  return {edited};
}

describe('decide', () => {
  test('decide appends a dated, attributed entry under the ticket\'s Decisions section', async () => {
    project(null);
    const {edited} = await decide(['7', 'use the small one'], '## What\n\nx\n\n## Decisions\n\nnone\n');
    const today = new Date().toISOString().slice(0, 10);
    expect(edited).toContain(`- ${today}, the-owner: use the small one`);
    expect(edited).not.toContain('none');
  });

  test('decide creates the Decisions section when the ticket has none', async () => {
    project(null);
    const {edited} = await decide(['7', 'go'], '## What\n\nx\n');
    expect(edited).toContain('## Decisions');
    expect(edited).toContain('the-owner: go');
  });

  test('decide on the halted ticket clears the halt with that ticket as the cause', async () => {
    const root = project('issue-7');
    await decide(['7', 'go with A'], '## What\n');
    expect(existsSync(join(root, '.forger', 'HALT'))).toBe(false);
    expect(events(root).at(-1)).toEqual(expect.objectContaining({event: 'halt_cleared', cause: 7, decision: 'go with A'}));
  });

  test('decide on a ticket the loop is not halted on leaves the loop state alone', async () => {
    const root = project('issue-8');
    const {edited} = await decide(['7', 'go'], '## What\n');
    expect(edited).not.toBeNull();
    expect(existsSync(join(root, '.forger', 'HALT'))).toBe(true);
    expect(events(root)).toHaveLength(1);
  });

  test('decide on a ticket set aside removes its needs-human label', async () => {
    const root = project(null);
    const e = {event: 'set_aside', at: '2030-01-01T00:00:00.000Z', iteration: 1, ticket: 'issue-7', reason: 'needs a key'};
    writeFileSync(join(root, '.forger', 'events.jsonl'), `${JSON.stringify(e)}\n`);
    const commands: string[] = [];
    const run: CommandRunner = cmd => {
      commands.push(cmd);
      return cmd.startsWith('gh api user') ? 'the-owner\n' : '';
    };
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
      await main(['decide', '7', 'use the key'], {run});
    } finally {
      log.mockRestore();
    }
    expect(commands).toContain("gh issue edit 7 --remove-label 'needs-human'");
    expect(commands.some(c => c.startsWith('gh issue edit 7 --add-label') && c.includes('ready-for-agent'))).toBe(true);
  });

  test('decide that returns a set-aside ticket to the queue records an event', async () => {
    const root = project(null);
    const e = {event: 'set_aside', at: '2030-01-01T00:00:00.000Z', iteration: 3, ticket: 'issue-7', reason: 'needs a key'};
    writeFileSync(join(root, '.forger', 'events.jsonl'), `${JSON.stringify(e)}\n`);
    await decide(['7', 'use the key'], '## What\n');
    expect(events(root).at(-1)).toEqual(expect.objectContaining({event: 'answered', ticket: 'issue-7', iteration: 3, reason: 'use the key'}));
  });

  test("decide takes who decided from the tracker's account", async () => {
    project(null);
    const commands: string[] = [];
    const run: CommandRunner = cmd => {
      commands.push(cmd);
      if (cmd.startsWith('gh api user')) return 'another-owner\n';
      return cmd.includes('--json body') ? '## What\n' : '';
    };
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
      await main(['decide', '7', 'go'], {run});
    } finally {
      log.mockRestore();
    }
    expect(commands).toContain('gh api user --jq .login');
    expect(commands.some(c => c.startsWith('gh issue edit 7 --body') && c.includes('another-owner: go'))).toBe(true);
  });

  test('decide on a ticket the loop did not set aside leaves its labels alone', async () => {
    project(null);
    const commands: string[] = [];
    const run: CommandRunner = cmd => {
      commands.push(cmd);
      return cmd.startsWith('gh api user') ? 'the-owner\n' : '';
    };
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
      await main(['decide', '7', 'go'], {run});
    } finally {
      log.mockRestore();
    }
    expect(commands.some(c => c.includes('--remove-label'))).toBe(false);
  });

  test('decide without a number and text is refused', async () => {
    project(null);
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const {edited} = await decide(['7'], '');
      expect(edited).toBeNull();
      expect(process.exitCode).toBe(1);
    } finally {
      err.mockRestore();
    }
  });
});
