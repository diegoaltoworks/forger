import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {eventLine, parseAllEvents, terminalEvent} from '../../loop';
import type {CliDeps} from '../command';
import {main} from '../main';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  process.exitCode = 0;
});

const NOTIFY = 'cat >> got.txt; printf \'%s\' "$0 $*" > args.txt';
const TOKEN = `ghp_${'a'.repeat(36)}`;

interface World {
  root: string;
  comments: string[];
  parked: Array<{number: number; title: string; labels: Array<{name: string}>; body: string}>;
  /** Set to move the clock the supervisor reads. */
  clock: number;
  env: Record<string, string>;
  /** Overrides what a command prints. */
  answer?: (cmd: string) => string | undefined;
  /** Stands in for the engine's commands. */
  engine?: CliDeps['engine'];
}

function world(supervise: Record<string, unknown> = {notify_command: NOTIFY}): World {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-tell-')));
  dirs.push(root);
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], {cwd: root});
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'github', label: 'ready'}, supervise, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl', log: '.forger/automation.log'}}));
  return {root, comments: [], parked: [], clock: Date.now(), env: {}};
}

function halt(w: World, reason: string): void {
  writeFileSync(join(w.root, '.forger', 'HALT'), reason);
  appendFileSync(join(w.root, '.forger', 'events.jsonl'), eventLine(terminalEvent('stalled', 1, 'issue-7', reason)));
}

function gh(w: World, cmd: string): string {
  if (cmd.startsWith('gh issue comment')) {
    w.comments.push(cmd);
    return '';
  }
  if (cmd.startsWith('gh issue list')) {
    if (cmd.includes('Forger loop')) return JSON.stringify([{number: 1, title: 'Forger loop'}]);
    return JSON.stringify(w.parked.filter(i => i.labels.some(l => cmd.includes(l.name))));
  }
  if (cmd.startsWith('gh issue view')) return cmd.includes('comments') ? '' : JSON.stringify({labels: []});
  return cmd.startsWith('gh') ? '[]' : '';
}

async function command(w: World, args: string[]): Promise<string> {
  const lines: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const deps: CliDeps = {
    run: cmd => w.answer?.(cmd) ?? gh(w, cmd),
    env: w.env,
    now: () => w.clock,
    engine: w.engine ?? (() => ({exitCode: 0, stdout: 'engine started', stderr: ''})),
    // A long-running supervisor is stopped after its first pass.
    onStop: handler => (stop = handler),
    sleep: async () => stop('SIGTERM'),
  };
  let stop: (signal: string) => void = () => {};
  const cwd = process.cwd();
  process.chdir(w.root);
  try {
    await main(args, deps);
  } finally {
    process.chdir(cwd);
    log.mockRestore();
    error.mockRestore();
  }
  return lines.join('\n');
}

const tick = (w: World) => command(w, ['supervise', '--once']);
const notified = (w: World) => (existsSync(join(w.root, 'got.txt')) ? readFileSync(join(w.root, 'got.txt'), 'utf-8') : '');
const events = (w: World) => readFileSync(join(w.root, '.forger', 'events.jsonl'), 'utf-8');
const told = (w: World) => parseAllEvents(events(w)).filter(e => e.event === 'owner_told');
const park = (w: World, number: number, title: string) => w.parked.push({number, title, labels: [{name: 'needs-info'}], body: ''});

describe('telling the owner', () => {
  test('a halt is told to the owner at once, on the status issue and through the notify command', async () => {
    const w = world();
    halt(w, 'nothing changed');
    await tick(w);
    expect(w.comments).toHaveLength(1);
    expect(w.comments[0]).toStartWith('gh issue comment 1 ');
    expect(notified(w)).toStartWith('halt issue-7 - nothing changed');
    expect(told(w)).toMatchObject([{item: 'halt', ticket: 'issue-7', reason: expect.stringContaining('nothing changed')}]);
  });

  test('an item already told is not told again', async () => {
    const w = world();
    halt(w, 'nothing changed');
    await tick(w);
    const first = notified(w);
    await tick(w);
    expect(w.comments).toHaveLength(1);
    expect(notified(w)).toBe(first);
    expect(told(w)).toHaveLength(1);
  });

  test('after a stop and a resume, the last comment says that the loop runs again, once', async () => {
    const w = world();
    halt(w, 'a planned stop');
    await tick(w);
    rmSync(join(w.root, '.forger', 'HALT'));
    appendFileSync(join(w.root, '.forger', 'events.jsonl'), eventLine(terminalEvent('halt_cleared', 1, null, 'a planned stop')));
    await tick(w);
    await tick(w);
    expect(w.comments).toHaveLength(2);
    expect(w.comments[1]).toContain('the loop runs again');
    expect(told(w).map(e => e.item)).toEqual(['halt', 'resumed']);
  });

  test('a loop whose engine does not start after a resume is not said to run', async () => {
    const w = world();
    const ready = {number: 7, state: 'OPEN', labels: {nodes: [{name: 'ready'}]}, timelineItems: {nodes: []}};
    w.answer = cmd => (cmd.startsWith('gh api graphql') ? JSON.stringify([{data: {repository: {issues: {nodes: [ready]}}}}]) : undefined);
    w.engine = () => ({exitCode: 1, stdout: '', stderr: 'no engine'});
    halt(w, 'a planned stop');
    rmSync(join(w.root, '.forger', 'HALT'));
    appendFileSync(join(w.root, '.forger', 'events.jsonl'), eventLine(terminalEvent('halt_cleared', 1, null, 'a planned stop')));
    expect(await tick(w)).toContain('queued: start_failed');
    expect(w.comments.join('\n')).not.toContain('runs again');
  });

  test('an item that changed after it was told is told again', async () => {
    const w = world();
    halt(w, 'nothing changed');
    await tick(w);
    halt(w, 'the disk is full');
    await tick(w);
    expect(w.comments).toHaveLength(2);
    expect(notified(w)).toContain('the disk is full');
  });

  test('items that are not urgent are told together, at most once per digest interval', async () => {
    const w = world({notify_command: NOTIFY, digest_minutes: 10});
    park(w, 3, 'Three');
    park(w, 4, 'Four');
    await tick(w);
    expect(w.comments).toHaveLength(1);
    expect(told(w).map(e => e.ticket)).toEqual(['issue-3', 'issue-4']);
    park(w, 5, 'Five');
    w.clock += 9 * 60_000;
    await tick(w);
    expect(w.comments).toHaveLength(1);
    w.clock += 60_000;
    await tick(w);
    expect(w.comments).toHaveLength(2);
    expect(told(w).map(e => e.ticket)).toEqual(['issue-3', 'issue-4', 'issue-5']);
  });

  test("the digest's text is the report's waiting-on-the-owner section", async () => {
    const w = world();
    park(w, 3, 'Three');
    await tick(w);
    const report = await command(w, ['report']);
    const section = /\*\*Waiting on you\*\*\n(?:- .*(?:\n|$))+/.exec(report)![0].trimEnd();
    expect(section).toContain('#3 Three');
    expect(notified(w)).toBe(section);
  });

  test('a notify command that fails is logged and the supervisor goes on', async () => {
    const w = world({notify_command: 'echo broken >&2; exit 3'});
    halt(w, 'nothing changed');
    const out = await tick(w);
    expect(out).toContain('supervise.notify_command failed with exit 3: broken');
    expect(out).toContain('queued: halt issue-7');
    expect(w.comments).toHaveLength(1);
    expect(told(w)).toHaveLength(1);
  });

  test('the notify command gets the text on standard input and none of it in its arguments', async () => {
    const w = world();
    halt(w, 'nothing changed');
    await tick(w);
    expect(notified(w)).toContain('nothing changed');
    expect(readFileSync(join(w.root, 'args.txt'), 'utf-8')).not.toContain('nothing');
  });

  test('with no notify command the status issue is still commented', async () => {
    const w = world({});
    halt(w, 'nothing changed');
    await tick(w);
    expect(w.comments).toHaveLength(1);
    expect(told(w)).toHaveLength(1);
  });

  test('no token and no environment value reaches the status issue, the notify command, an event or the log', async () => {
    const w = world();
    w.env = {SOME_SECRET: 'hunter2-hunter2'};
    halt(w, `push refused for hunter2-hunter2 and ${TOKEN}`);
    await command(w, ['supervise', '--repos', w.root]);
    const log = readFileSync(join(w.root, '.forger', 'automation.log'), 'utf-8');
    expect(log).toContain('push refused');
    for (const text of [log, notified(w), w.comments.join('\n'), told(w).map(e => e.reason).join('\n')]) {
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain(TOKEN);
    }
    expect(notified(w)).toContain('[redacted]');
  });

  test('an ordinary environment value is removed as a whole word and does not cut into a longer one', async () => {
    const w = world();
    w.env = {USER: 'runner'};
    halt(w, 'runner stopped on runnervm5');
    await tick(w);
    expect(notified(w)).toContain('[redacted] stopped on runnervm5');
  });
});

describe('what a tick does with pull requests and failures', () => {
  const green = (number: number) => ({number, headRefName: `feat/issue-${number}`, headRefOid: 'abc', author: {login: 'bot'}, labels: [], statusCheckRollup: [{__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'SUCCESS'}]});

  test('a green pull request is verified then merged, and one verify refuses is queued and not merged', async () => {
    const w = world();
    w.answer = cmd => (cmd.startsWith('gh api user') ? 'bot\n' : cmd.startsWith('gh pr list --state open --limit 100') ? JSON.stringify([green(4), green(5)]) : undefined);
    const ran: string[] = [];
    w.engine = (_repo, args) => {
      ran.push(args.slice(0, 3).join(' '));
      return args[2] === '4' && args[0] === 'verify' ? {exitCode: 1, stdout: '', stderr: 'blocked'} : {exitCode: 0, stdout: 'done', stderr: ''};
    };
    const out = await tick(w);
    expect(ran.filter(r => / --pr /.test(r))).toEqual(['verify --pr 4', 'verify --pr 5', 'merge --pr 5']);
    expect(out).toContain('PR #4 is green and verify refused it: blocked');
    expect(process.exitCode).toBe(1);
  });

  test('a merged head that was never verified is recovered, unless its revert is already filed or the tracker cannot say', async () => {
    const search = (cmd: string) => cmd.startsWith('gh issue list') && cmd.includes('Revert or fix PR #5');
    const answers: Array<[(cmd: string) => string | undefined, string[]]> = [
      [() => undefined, ['recover']],
      [cmd => (search(cmd) ? JSON.stringify([{number: 9, title: 'Revert or fix PR #5: x', labels: [], body: ''}]) : undefined), []],
      [
        cmd => {
          if (search(cmd)) throw new Error('offline');
          return undefined;
        },
        [],
      ],
    ];
    for (const [answer, expected] of answers) {
      const w = world({});
      writeFileSync(join(w.root, '.forger', 'HALT'), 'PR #5 merged unverified');
      appendFileSync(join(w.root, '.forger', 'events.jsonl'), eventLine(terminalEvent('unverified', 1, 'issue-7', 'PR #5 merged unverified')));
      w.answer = answer;
      const ran: string[] = [];
      w.engine = (_repo, args) => (ran.push(args[0]!), {exitCode: 0, stdout: 'ok', stderr: ''});
      await tick(w);
      expect(ran.filter((r): boolean => r === 'recover')).toEqual(expected);
    }
  });

  test('items waiting on the owner that cannot be read fail the tick with why', async () => {
    const w = world({});
    w.answer = cmd => {
      if (cmd.startsWith('gh issue list') && cmd.includes('needs-info')) throw new Error('offline');
      return undefined;
    };
    const out = await tick(w);
    expect(out).toContain('the items waiting on the owner: ');
    expect(process.exitCode).toBe(1);
  });
});

describe('what a tick reads about work in flight', () => {
  test('drafts left unfiled are queued, and a pull request a worker is building is left to it', async () => {
    const w = world({});
    writeFileSync(join(w.root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'github', label: 'ready'}, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl', state: '.forger/state.json'}}));
    const run = {ticket: 'issue-4', pid: process.pid, iteration: 1, started_at: new Date().toISOString()};
    writeFileSync(join(w.root, '.forger', 'state.json'), JSON.stringify({status: 'running', in_flight: [run]}));
    appendFileSync(join(w.root, '.forger', 'events.jsonl'), eventLine(terminalEvent('structure_tickets_filed', 1, 'issue-2', 'two drafts', new Date(), {unfiled: true})));
    const green = {number: 4, headRefName: 'feat/issue-4', headRefOid: 'abc', author: {login: 'bot'}, labels: [], statusCheckRollup: [{__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'SUCCESS'}]};
    w.answer = cmd => (cmd.startsWith('gh api user') ? 'bot\n' : cmd.startsWith('gh pr list --state open --limit 100') ? JSON.stringify([green]) : undefined);
    const ran: string[] = [];
    w.engine = (_repo, args) => (ran.push(args[0]!), {exitCode: 0, stdout: 'ok', stderr: ''});
    const out = await tick(w);
    expect(out).toContain('two drafts');
    expect(ran).not.toContain('merge');
  });
});

describe('what a tick reads from a backlog file', () => {
  test('a set-aside ticket is queued until it is completed', async () => {
    const w = world({});
    writeFileSync(join(w.root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl', state: '.forger/state.json'}}));
    writeFileSync(join(w.root, '.forger', 'backlog.json'), JSON.stringify({features: {a: {status: 'not_started', priority: 'P0'}}}));
    writeFileSync(join(w.root, '.forger', 'state.json'), JSON.stringify({status: 'idle', set_aside_tasks: [{ticket: 'a', reason: 'needs a key', at: new Date().toISOString(), kind: 'ticket', iteration: 1, footprint: null}]}));
    expect(await tick(w)).toContain('needs a key');
  });
});

describe('what a tick reads from Jira', () => {
  test('a ticket is named by its key', async () => {
    const w = world({});
    writeFileSync(join(w.root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'jira', jira: {site: 'https://x.atlassian.net', project: 'AB'}}, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl'}}));
    appendFileSync(join(w.root, '.forger', 'events.jsonl'), eventLine(terminalEvent('structure_tickets_filed', 1, 'issue-2', 'two drafts', new Date(), {unfiled: true})));
    w.answer = cmd => (cmd.includes('curl ') ? '{"issues": []}\n200' : '');
    expect(await tick(w)).toContain('AB-2');
  });
});
