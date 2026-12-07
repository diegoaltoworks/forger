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
    run: cmd => gh(w, cmd),
    env: w.env,
    now: () => w.clock,
    engine: () => ({exitCode: 0, stdout: 'engine started', stderr: ''}),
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
