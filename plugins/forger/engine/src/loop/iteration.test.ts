import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {type BacklogData, backlogFrom} from '../backlog';
import {localStateFor, memoryStateStore} from '../adapters';
import {mergeConfig} from '../config';
import {keepsWork} from './iteration';
import {AutomationRunner} from './runner';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const data: BacklogData = {features: {the_ticket: {priority: 'P0', status: 'not_started', depends_on: []}}};

describe('runIteration', () => {
  test('a runner given no agent runner refuses to run an iteration', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-iteration-'));
    dirs.push(root);
    const config = mergeConfig({});
    const runner = new AutomationRunner(root, config, backlogFrom(() => data, config), {stateStore: memoryStateStore(), gitRunner: () => ''});
    await expect(runner.runIteration(1)).rejects.toThrow('no agent runner was given to this runner');
  });
});

/** One iteration in which another ticket's merge moves base while the worker runs, with no PR for its own branch. */
async function runBesideAnotherMerge(says: 'decline' | 'stop') {
  const root = mkdtempSync(join(tmpdir(), 'forger-iteration-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  const config = mergeConfig({});
  let spawned = false;
  const git = (cmd: string): string => {
    if (cmd === "git rev-parse 'origin/main'") return spawned ? 'bbb' : 'aaa';
    if (cmd === "git merge-base --is-ancestor 'aaa' 'bbb' && echo yes") return 'yes';
    if (cmd === 'git branch --show-current') return spawned ? 'feat/the_ticket' : 'main';
    if (cmd === "git ls-remote --heads origin 'feat/the_ticket'") return 'ccc';
    if (cmd === 'git reflog --format="%H %gs"') return spawned ? 'ccc commit: wip\naaa checkout: moving from main to feat/the_ticket' : '';
    return '';
  };
  const runner = new AutomationRunner(root, config, backlogFrom(() => data, config), {
    stateStore: localStateFor(root, config),
    gitRunner: git,
    agent: {
      run: async () => {
        spawned = true;
        if (says === 'decline') writeFileSync(join(root, '.forger', 'declined.json'), JSON.stringify({ticket: 'the_ticket', reason: 'too-large', detail: 'split it', parts: ['First half'], at: 't'}));
        return {exitCode: 0, signal: null, output: '<process>stop</process> too large', timedOut: false};
      },
    },
  });
  const merged = await runner.runIteration(1);
  const read = (file: string) => readFileSync(join(root, '.forger', file), 'utf-8');
  return {merged, state: JSON.parse(read('state.json')), log: read('work.log'), events: read('events.jsonl')};
}

describe('a run whose ticket did not merge', () => {
  test('a run that declined while another ticket merged is a decline, not a merge', async () => {
    const r = await runBesideAnotherMerge('decline');
    expect(r.merged).toBe(false);
    expect(r.state.status).toBe('declined');
    expect(r.state.completed_iterations).toBe(0);
    expect(r.state.declined_tasks).toEqual([{ticket: 'the_ticket', reason: 'too-large', iteration: 1}]);
  });

  test('the event the engine records for a decline keeps its parts', async () => {
    const r = await runBesideAnotherMerge('decline');
    const events = r.events.trim().split('\n').map(l => JSON.parse(l));
    expect(events.find(e => e.event === 'declined')).toMatchObject({ticket: 'the_ticket', reason: 'too-large: split it', parts: ['First half']});
  });

  test('a run that claimed a stop with its branch pushed and unmerged is set aside, not merged', async () => {
    const r = await runBesideAnotherMerge('stop');
    expect(r.merged).toBe(false);
    expect(r.state.status).toBe('set-aside');
    expect(r.state.completed_iterations).toBe(0);
    expect(r.state.set_aside_tasks.map((t: {ticket: string}) => t.ticket)).toEqual(['the_ticket']);
  });

  test('the iteration log does not say merged for a run whose ticket did not merge', async () => {
    for (const says of ['decline', 'stop'] as const) {
      const r = await runBesideAnotherMerge(says);
      expect(r.log).not.toContain('Iteration 1 merged');
      expect(r.log).not.toContain('claimed stop but merged');
      expect(r.events).not.toContain('"merged"');
    }
  });
});

describe('keepsWork', () => {
  test('the work of a merged run is never committed again', () => {
    expect(keepsWork({merged: true, status: 'success'})).toBe(false);
    expect(keepsWork({merged: false, status: 'set-aside'})).toBe(true);
    expect(keepsWork({merged: false, status: 'conflict'})).toBe(false);
  });
});

describe('worker dependency setup', () => {
  function setup() {
    const root = mkdtempSync(join(tmpdir(), 'forger-install-'));
    dirs.push(root);
    mkdirSync(join(root, '.git'));
    const config = mergeConfig({});
    const calls: string[] = [];
    const store = localStateFor(root, config);
    let fail = false;
    let prompt = '';
    const runner = () => new AutomationRunner(root, config, backlogFrom(() => data, config), {
      stateStore: store,
      gitRunner: cmd => {
        if (cmd.includes('ls-files')) return 'bun.lock\0';
        if (cmd.includes('--git-path')) return join(root, '.git', 'forger-installed-lockfiles.json');
        if (cmd.includes('bun install')) {
          calls.push(cmd);
          if (fail) throw new Error('registry unavailable');
        }
        return '';
      },
      agent: {run: async o => {
        calls.push('worker');
        prompt = o.prompt;
        return {exitCode: 1, signal: null, output: '', timedOut: false};
      }},
    });
    const lock = join(root, 'bun.lock');
    writeFileSync(lock, 'first lock');
    return {root, calls, lock, store, runner, fail: () => { fail = true; }, prompt: () => prompt};
  }

  test('a changed lockfile runs the frozen install before the worker starts', async () => {
    const t = setup();
    await t.runner().runIteration(1);
    expect(t.calls).toHaveLength(2);
    expect(t.calls[0]).toContain('bun install --frozen-lockfile');
    expect(t.calls[1]).toBe('worker');
    writeFileSync(t.lock, 'changed lock');
    await t.runner().runIteration(2);
    expect(t.calls.filter(c => c.includes('bun install'))).toHaveLength(2);
    expect(readFileSync(t.lock, 'utf-8')).toBe('changed lock');
    expect(readFileSync(join(t.root, '.forger/work.log'), 'utf-8')).toContain('Installed bun.lock');
  });

  test('an unchanged lockfile runs no install', async () => {
    const t = setup();
    await t.runner().runIteration(1);
    t.calls.length = 0;
    // A fresh runner must read the successful installation from disk.
    await t.runner().runIteration(2);
    expect(t.calls).toEqual(['worker']);
    expect(t.prompt()).toContain('clear the generated type caches');
  });

  test('a failed install ends the run as an infrastructure error', async () => {
    const t = setup();
    t.fail();
    await t.runner().runIteration(1);
    expect(t.calls).toHaveLength(1);
    const state = JSON.parse(readFileSync(join(t.root, '.forger/state.json'), 'utf-8'));
    expect(state.last_error).toContain('infrastructure error');
    expect(state.last_error).toContain('bun install --frozen-lockfile');
    expect(state.in_flight).toEqual([]);
    expect(state.failed_iterations).toBe(0);
    expect(state.consecutive_failures).toBe(0);
    expect(state.set_aside_tasks).toEqual([]);
  });
});
