import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';
import {spawn} from 'child_process';

import {main} from './main';
import {defaultState} from '../loop';
import type {CommandRunner} from '../ports';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-halt-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {a: {status: 'not_started', priority: 'P0'}}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, allow_unguarded: true}));
  const state = defaultState();
  state.status = 'running';
  state.in_flight = [{ticket: 'issue-7', pid: null, session_id: 's', snapshot: null, started_at: new Date().toISOString()}];
  writeFileSync(join(root, '.forger', 'state.json'), JSON.stringify(state));
  return root;
}

async function runHalt(argv: string[], deps: {sleep?: (ms: number) => Promise<void>; now?: () => number} = {}): Promise<string> {
  const lines: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  const run: CommandRunner = () => '';
  try {
    await main(argv, {run, ...deps});
  } finally {
    log.mockRestore();
    err.mockRestore();
  }
  return lines.join('\n');
}

function lockFile(root: string): string {
  return join(root, '.forger', 'runner.lock');
}

describe('halt --wait', () => {
  test('halt --wait returns once the runner\'s pid has exited and names its last ticket', async () => {
    const root = project();
    process.chdir(root);
    const child = spawn('sleep', ['30'], {stdio: 'ignore'});
    const exited = new Promise<void>(r => child.on('exit', () => r()));
    writeFileSync(lockFile(root), String(child.pid));
    let polls = 0;
    const sleep = async () => {
      if (++polls === 2) {
        appendFileSync(join(root, '.forger', 'events.jsonl'), `${JSON.stringify({event: 'completed', at: new Date().toISOString(), iteration: 1, ticket: 'issue-7', reason: null})}\n`);
        child.kill('SIGKILL');
        await exited;
      }
    };
    const out = await runHalt(['halt', 'pause', '--wait'], {sleep});
    expect(process.exitCode ?? 0).toBe(0);
    expect(out).toContain('has stopped');
    expect(out).toContain('issue-7');
    expect(out).toContain('completed');
  });

  test('halt --wait exits 1 at its timeout while the runner is alive', async () => {
    const root = project();
    process.chdir(root);
    writeFileSync(lockFile(root), String(process.pid));
    let t = 0;
    const out = await runHalt(['halt', '--wait', '--timeout', '2'], {sleep: async () => void (t += 1000), now: () => t});
    expect(process.exitCode).toBe(1);
    expect(out).toContain(`pid ${process.pid} is still alive`);
    expect(existsSync(join(root, '.forger', 'HALT'))).toBe(true);
  });

  test('halt --wait with no runner returns at once', async () => {
    const root = project();
    process.chdir(root);
    let slept = 0;
    const out = await runHalt(['halt', '--wait'], {sleep: async () => void slept++});
    expect(process.exitCode ?? 0).toBe(0);
    expect(slept).toBe(0);
    expect(out).toContain('No runner is alive');
  });
});
