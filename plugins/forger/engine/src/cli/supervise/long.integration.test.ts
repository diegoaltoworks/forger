import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {hostname, tmpdir} from 'os';
import {basename, join} from 'path';

import {mergeConfig} from '../../config';
import {eventLine, terminalEvent, type EventKind} from '../../loop';
import type {CliDeps} from '../command';
import {main} from '../main';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  process.exitCode = 0;
});

function loop(supervise: Record<string, number> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-long-')));
  dirs.push(root);
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], {cwd: root});
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {a: {status: 'not_started', priority: 'P0'}}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, supervise, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl'}}));
  return root;
}

const emit = (root: string, event: EventKind) => appendFileSync(join(root, '.forger', 'events.jsonl'), eventLine(terminalEvent(event, 1, 'a', 'why')));
const lease = (root: string) => join(root, '.forger', 'tmp', 'supervisor-lease.json');

interface Run {
  starts: Array<[number, string]>;
  out: string;
  errors: string;
  code: number;
}

/** Runs the supervisor on a clock the sleeps drive, and signals it after `seconds`. */
async function run(repos: string[], seconds: number, at: (second: number) => void = () => {}): Promise<Run> {
  let clock = Date.now();
  let second = 0;
  let stop: (signal: string) => void = () => {};
  const starts: Array<[number, string]> = [];
  const lines: string[] = [];
  const errors: string[] = [];
  const deps: CliDeps = {
    now: () => clock,
    sleep: async ms => {
      clock += ms;
      second += ms / 1000;
      at(second);
      if (second >= seconds) stop('SIGTERM');
    },
    onStop: handler => (stop = handler),
    engine: repo => {
      starts.push([second, repo]);
      return {exitCode: 0, stdout: 'engine started', stderr: ''};
    },
  };
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.join(' ')));
  process.exitCode = 0;
  try {
    await main(['supervise', '--repos', repos.join(',')], deps);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {starts, out: lines.join('\n'), errors: errors.join('\n'), code: Number(process.exitCode)};
}

describe('supervise --repos', () => {
  test('the supervisor runs the tick for a loop when an event arrives for it', async () => {
    const a = loop({interval_seconds: 1000});
    const b = loop({interval_seconds: 1000});
    const {starts, code} = await run([a, b], 10, second => {
      if (second === 3) emit(b, 'runner_gone');
    });
    expect(starts).toEqual([[0, a], [0, b], [3, b]]);
    expect(code).toBe(0);
  });

  test('the supervisor ticks on an owner_merged event', async () => {
    const a = loop({interval_seconds: 1000});
    const {starts} = await run([a], 10, second => {
      if (second === 3) emit(a, 'owner_merged');
    });
    expect(starts).toEqual([[0, a], [3, a]]);
  });

  test('an owner_merged event resets the restart limit', async () => {
    const a = loop({interval_seconds: 1000, max_restarts: 1});
    const {starts} = await run([a], 10, second => {
      if (second === 3) emit(a, 'owner_merged');
    });
    expect(starts).toEqual([[0, a], [3, a]]);
  });

  test('the supervisor runs the tick for every loop at its interval', async () => {
    const a = loop({interval_seconds: 4, max_restarts: 9});
    const b = loop({interval_seconds: 6, max_restarts: 9});
    const {starts} = await run([a, b], 13);
    expect(starts.filter(s => s[1] === a).map(s => s[0])).toEqual([0, 4, 8, 12]);
    expect(starts.filter(s => s[1] === b).map(s => s[0])).toEqual([0, 6, 12]);
  });

  test('a second supervisor for the same loop is refused and names the holder', async () => {
    const held = loop();
    const free = loop();
    const holder = `${hostname()}:${process.pid}:first`;
    mkdirSync(join(held, '.forger', 'tmp'));
    const now = new Date().toISOString();
    writeFileSync(lease(held), JSON.stringify({holder, host: hostname(), acquired_at: now, renewed_at: now, ttl_seconds: 600}));
    const {starts, out} = await run([held, free], 3);
    expect(out).toContain(`supervise [${basename(held)}] left out: a supervisor already holds it, ${holder}`);
    expect(starts).toEqual([[0, free]]);
    expect(JSON.parse(readFileSync(lease(held), 'utf-8')).holder).toBe(holder);

    const alone = await run([held], 3);
    expect(alone.errors).toContain('no repository is left');
    expect(alone.code).toBe(1);
  });

  test('after the configured restarts with no merge between them the supervisor stops restarting and queues a restart_limit item', async () => {
    const root = loop({interval_seconds: 2, max_restarts: 2});
    const {starts, out} = await run([root], 11);
    expect(starts.map(s => s[0])).toEqual([0, 2]);
    expect(out.match(/queued: restart_limit/g)).toHaveLength(1);
    expect(readFileSync(join(root, '.forger', 'work.log'), 'utf-8')).toContain('queued: restart_limit');

    // The count is the loop's, so a new supervisor does not start it over.
    expect((await run([root], 3)).starts).toEqual([]);
  });

  test('a merge resets the restart count', async () => {
    const root = loop({interval_seconds: 2, max_restarts: 2});
    const {starts} = await run([root], 13, second => {
      if (second === 7) emit(root, 'merged');
    });
    expect(starts.map(s => s[0])).toEqual([0, 2, 8, 10]);
  });

  test('a termination signal releases the leases', async () => {
    const a = loop();
    const b = loop();
    const held: boolean[] = [];
    const {out, code} = await run([a, b], 3, () => held.push(existsSync(lease(a)) && existsSync(lease(b))));
    expect(held.every(Boolean)).toBe(true);
    expect(existsSync(lease(a))).toBe(false);
    expect(existsSync(lease(b))).toBe(false);
    expect(out).toContain('released the lease');
    expect(code).toBe(0);
  });

  test('the supervise settings are validated and have defaults', () => {
    expect(mergeConfig({}).supervise).toEqual({interval_seconds: 300, max_restarts: 3, digest_minutes: 60});
    expect(mergeConfig({supervise: {max_restarts: 0, digest_minutes: 60}}).supervise).toEqual({interval_seconds: 300, max_restarts: 0, digest_minutes: 60});
    for (const bad of [0, 1.5, '60']) expect(() => mergeConfig({supervise: {interval_seconds: bad as number}})).toThrow('supervise.interval_seconds');
    for (const bad of [-1, 1.5, '3']) expect(() => mergeConfig({supervise: {max_restarts: bad as number}})).toThrow('supervise.max_restarts');
    for (const bad of [0, 1.5, '60']) expect(() => mergeConfig({supervise: {digest_minutes: bad as number}})).toThrow('supervise.digest_minutes');
    for (const bad of [' ', 3]) expect(() => mergeConfig({supervise: {notify_command: bad as string}})).toThrow('supervise.notify_command');
    expect(mergeConfig({supervise: {notify_command: 'notify'}}).supervise.notify_command).toBe('notify');
  });
});

describe('the supervisor process', () => {
  test('a repository that cannot be read is left out and named, and the others are supervised', async () => {
    const broken = loop();
    writeFileSync(join(broken, '.forger', 'workloop.config.json'), 'not json');
    const {errors, code} = await run([broken, loop()], 1);
    expect(errors).toContain(`supervise [${basename(broken)}] left out: `);
    expect(code).toBe(0);
  });

  test('SIGTERM stops it when the caller registers nothing else', async () => {
    const root = loop();
    const before = {SIGTERM: process.listeners('SIGTERM'), SIGINT: process.listeners('SIGINT')};
    const log = spyOn(console, 'log').mockImplementation(() => {});
    let sleeps = 0;
    try {
      await main(['supervise', '--repos', root], {
        engine: () => ({exitCode: 0, stdout: '', stderr: ''}),
        sleep: async () => {
          sleeps++;
          // Only the supervisor's own listener: other suites in this process listen for the signal too.
          for (const l of process.listeners('SIGTERM')) if (!before.SIGTERM.includes(l)) l('SIGTERM');
        },
      });
    } finally {
      log.mockRestore();
      for (const signal of ['SIGTERM', 'SIGINT'] as const) {
        for (const l of process.listeners(signal)) if (!before[signal].includes(l)) process.removeListener(signal, l);
      }
    }
    expect(sleeps).toBe(1);
    expect(existsSync(lease(root))).toBe(false);
  });
});

describe('the supervisor process with --json', () => {
  test('prints each tick as one line of JSON, and pauses on the real clock', async () => {
    const root = loop();
    const lines: string[] = [];
    const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
    let stop: (signal: string) => void = () => {};
    try {
      await main(['supervise', '--repos', root, '--json'], {
        engine: () => (setTimeout(() => stop('SIGTERM'), 20), {exitCode: 0, stdout: 'started', stderr: ''}),
        onStop: handler => (stop = handler),
      });
    } finally {
      log.mockRestore();
    }
    const ticks = lines.map(l => JSON.parse(l) as {repo: string; done?: unknown[]});
    expect(ticks[0]?.done).toHaveLength(1);
  });
});
