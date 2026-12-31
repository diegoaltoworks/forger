import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {basename, join} from 'path';

import {eventLine, terminalEvent, type EventKind} from '../../loop';
import type {CliDeps} from '../command';
import {main} from '../main';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
  process.exitCode = 0;
});

function loop(features: Record<string, unknown>, halt?: {event: EventKind; reason: string}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-supervise-')));
  dirs.push(root);
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], {cwd: root});
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl'}}));
  if (halt) {
    writeFileSync(join(root, '.forger', 'HALT'), halt.reason);
    writeFileSync(join(root, '.forger', 'events.jsonl'), eventLine(terminalEvent(halt.event, 1, 'a', halt.reason)));
  }
  return root;
}

const READY = {a: {status: 'not_started', priority: 'P0'}};

async function supervise(args: string[], engine: NonNullable<CliDeps['engine']>): Promise<{out: string; code: number}> {
  const lines: string[] = [];
  const spy = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  process.exitCode = 0;
  try {
    await main(['supervise', '--once', ...args], {engine});
  } finally {
    spy.mockRestore();
  }
  return {out: lines.join('\n'), code: Number(process.exitCode)};
}

describe('supervise --once', () => {
  test('a sweep that fails is reported and the tick still succeeds', async () => {
    const root = loop({});
    writeFileSync(join(root, '.forger', 'tmp'), 'a file where the folder belongs');
    const errors: string[] = [];
    const spy = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.join(' ')));
    try {
      const {code} = await supervise(['--repos', root], () => ({exitCode: 0, stdout: '', stderr: ''}));
      expect(code).toBe(0);
      expect(errors.join('\n')).toContain('were not swept');
    } finally {
      spy.mockRestore();
    }
  });

  test('the supervisor sweeps dead verify checkouts at most once an hour', async () => {
    const root = loop({});
    const tmp = join(root, '.forger', 'tmp');
    const dead = (name: string): string => {
      const dir = join(tmp, name);
      mkdirSync(dir, {recursive: true});
      return dir;
    };
    const errors: string[] = [];
    const spy = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void errors.push(a.join(' ')));
    const out = spyOn(console, 'log').mockImplementation(() => {});
    const tickAt = (ms: number) => main(['supervise', '--once', '--repos', root], {now: () => ms, engine: () => ({exitCode: 0, stdout: '', stderr: ''})});
    const hour = 60 * 60 * 1000;
    try {
      const first = dead('verify-1-aaaa');
      await tickAt(hour);
      expect(existsSync(first)).toBe(false);
      const second = dead('verify-2-bbbb');
      await tickAt(2 * hour - 1);
      expect(existsSync(second)).toBe(true);
      await tickAt(2 * hour);
      expect(existsSync(second)).toBe(false);
      expect(errors.filter(l => l.includes('removed verify checkout'))).toHaveLength(2);
    } finally {
      spy.mockRestore();
      out.mockRestore();
    }
  });

  test('supervise --once prints for each repository what it did and what it queued', async () => {
    const ready = loop(READY);
    const stalled = loop(READY, {event: 'stalled', reason: 'nothing changed'});
    const calls: Array<[string, string[]]> = [];
    const {out, code} = await supervise(['--repos', `${ready},${stalled}`], (repo, args) => {
      calls.push([repo, args]);
      return {exitCode: 0, stdout: 'engine started in its own session, pid 1\n', stderr: ''};
    });
    expect(calls).toEqual([[ready, ['run', '--continuous', '--detach']]]);
    expect(out.split('\n')).toEqual([
      `[${basename(ready)}]`,
      '  did: start - engine started in its own session, pid 1',
      '  queued: nothing',
      `[${basename(stalled)}]`,
      '  did: nothing',
      expect.stringContaining('  queued: halt a - nothing changed'),
    ]);
    expect(code).toBe(0);
  });

  test('supervise --once never clears a halt that recover does not clear', async () => {
    const aside = loop(READY, {event: 'halted', reason: 'Set aside 3 tickets in a row: issue-1, issue-2, issue-3'});
    const merged = loop(READY, {event: 'merged_red', reason: 'PR #4 merged red'});
    const calls: string[][] = [];
    const {out, code} = await supervise(['--repos', `${aside},${merged}`, '--json'], (_repo, args) => {
      calls.push(args);
      return {exitCode: 1, stdout: 'unchanged since set aside: issue-1\n', stderr: ''};
    });
    expect(calls).toEqual([['recover']]);
    for (const root of [aside, merged]) expect(existsSync(join(root, '.forger', 'HALT'))).toBe(true);
    const {loops} = JSON.parse(out);
    expect(loops[0].done).toEqual([{step: 'recover', ok: false, detail: 'unchanged since set aside: issue-1'}]);
    expect(loops.map((l: {queued: Array<{kind: string}>}) => l.queued.map(q => q.kind))).toEqual([['halt'], ['halt']]);
    expect(code).toBe(1);
  });

  test('with no --repos it works on the current repository, and without --once it refuses', async () => {
    const root = loop(READY);
    const cwd = process.cwd();
    process.chdir(root);
    try {
      const {out} = await supervise([], repo => ({exitCode: 0, stdout: repo, stderr: ''}));
      expect(out).toContain(`did: start - ${root}`);
      const error = spyOn(console, 'error').mockImplementation(() => {});
      await main(['supervise']);
      expect(error).toHaveBeenCalledWith('supervise: pass --once');
      error.mockRestore();
    } finally {
      process.chdir(cwd);
    }
  });

  test('a repository that cannot be read is named and fails the tick, and the others still run', async () => {
    const broken = loop(READY);
    writeFileSync(join(broken, '.forger', 'workloop.config.json'), 'not json');
    const ready = loop(READY);
    const {out, code} = await supervise(['--repos', `${broken},${ready}`], () => ({exitCode: 0, stdout: 'started', stderr: ''}));
    expect(out).toContain('could not be read:');
    expect(out).toContain('did: start - started');
    expect(code).toBe(1);
  });
});
