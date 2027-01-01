import {afterAll, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {execCapture, execRunner, gitStateStore} from '../../adapters';
import {type BacklogData, backlogFrom} from '../../backlog';
import {mergeConfig} from '../../config';
import type {AgentRunner} from '../../ports';
import {AutomationRunner, type RunnerDeps} from '../runner';
import {defaultState} from '../state';
import {appTokenRefusal, driveTicket, SAVE_MINUTES, ticketEnd, TICKET_EXIT_CODES, workerMinutes, type TicketEnd, type TicketFacts, type TicketPorts} from '.';

const root = mkdtempSync(join(tmpdir(), 'forger-one-ticket-'));
afterAll(() => rmSync(root, {recursive: true, force: true}));

const sh = (cwd: string, cmd: string) => {
  const r = execCapture(cwd)(cmd);
  if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.stderr}`);
  return r.stdout;
};

const open: BacklogData = {
  features: {
    first: {priority: 'P0', status: 'not_started', depends_on: []},
    named: {priority: 'P2', status: 'not_started', depends_on: []},
  },
};
const config = mergeConfig({state: {home: 'branch'}, limits: {pauseBetweenIterations: 0, pauseAfterFailure: 0}});
const limits = {minutes: () => 30, killGraceSeconds: 1};

let n = 0;
/** A remote with code on `main` and a state branch, and a clone made after both: nothing of forger on its disk but what is committed. */
function newClone() {
  const dir = join(root, String(n++));
  mkdirSync(dir);
  sh(root, `git init --bare -q -b main ${dir}/remote.git`);
  const seed = join(dir, 'seed');
  sh(root, `git clone -q ${dir}/remote.git ${seed} 2>/dev/null`);
  mkdirSync(join(seed, '.forger'));
  writeFileSync(join(seed, '.forger', '.gitignore'), '*\n!.gitignore\n');
  sh(seed, 'git checkout -q -B main && git add -f .forger/.gitignore && git -c user.name=t -c user.email=t@t commit -qm code && git push -q origin main');
  const store = (repo: string) => gitStateStore({repo, tmpDir: join(repo, '.forger', 'tmp')});
  store(seed).writeState(JSON.stringify({...defaultState(), iteration: 7}));
  const clone = join(dir, 'clone');
  sh(root, `git clone -q ${dir}/remote.git ${clone}`);
  sh(clone, 'git config user.name t && git config user.email t@t');
  const runner = (agent: AgentRunner, more: Partial<RunnerDeps> = {}) =>
    new AutomationRunner(clone, config, backlogFrom(() => open, config), {
      stateStore: store(clone),
      lease: {self: 'job', host: 'h', ttlSeconds: 900},
      gitRunner: execRunner(clone),
      gitCapture: execCapture(clone),
      agent,
      sleep: async () => {},
      terminal: {write: () => {}, clear: () => {}},
      ...more,
    });
  return {clone, runner, remote: `${dir}/remote.git`, elsewhere: store(seed)};
}

const stopping = (seen: {cwd: string; minutes: number}[]): AgentRunner => ({
  async run(o) {
    seen.push({cwd: o.cwd, minutes: o.timeoutMinutes});
    writeFileSync(join(o.cwd, 'half.txt'), 'half done');
    return {exitCode: 0, signal: null, output: '<process>stop</process>\nneeds a key', timedOut: false};
  },
});

describe('a run of one ticket', () => {
  test('a run of one ticket works in a new clone', async () => {
    const c = newClone();
    const seen: {cwd: string; minutes: number}[] = [];
    const done = await c.runner(stopping(seen)).runTicket('named', limits);

    expect(done.iterations).toEqual([8]);
    expect(seen).toEqual([{cwd: join(c.clone, '.forger', 'worktrees', 'named'), minutes: 30}]);
    const events = c.elsewhere.readEvents();
    expect(events).toContain('"event":"set_aside"');
    expect(events).not.toContain('"ticket":"first"');
    expect(c.elsewhere.readLease()).toBe(null);
    expect(sh(c.remote, 'git show feat/named:half.txt')).toBe('half done');
    expect(existsSync(join(c.clone, '.forger', 'output', 'iteration-8.log'))).toBe(true);
    expect(readFileSync(join(c.clone, '.forger', 'output', 'iteration-8.log'), 'utf-8')).toContain('needs a key');
  });

  test('a run ends without a change when another engine holds the lease', async () => {
    const c = newClone();
    c.elsewhere.claimLease({self: 'other', host: 'h2', ttlSeconds: 900, now: new Date()});
    const before = sh(c.remote, 'git for-each-ref');
    const seen: {cwd: string; minutes: number}[] = [];
    const runner = c.runner(stopping(seen));

    const done = await runner.runTicket('named', limits);

    expect(runner.endedBy).toBe('lease_held');
    expect([seen, done.iterations]).toEqual([[], []]);
    expect(sh(c.remote, 'git for-each-ref')).toBe(before);
  });

  test('the lease is free after the host stops the job', async () => {
    const c = newClone();
    const signals = new Map<string, () => void>();
    const exits: number[] = [];
    let started = (): void => {};
    const running = new Promise<void>(resolve => (started = resolve));
    const waiting: AgentRunner = {
      run: o =>
        new Promise(resolve => {
          o.abort?.addEventListener('abort', () => resolve({exitCode: 143, signal: 'SIGTERM', output: '', timedOut: false}));
          started();
        }),
    };
    let exited = (): void => {};
    const stopped = new Promise<void>(resolve => (exited = resolve));
    const runner = c.runner(waiting, {
      onSignal: (signal, handler) => void signals.set(signal, handler),
      exit: code => {
        exits.push(code);
        exited();
      },
    });

    const run = runner.runTicket('named', limits);
    await running;
    expect(c.elsewhere.readLease()).not.toBe(null);
    signals.get('SIGTERM')?.();
    await stopped;

    expect(exits).toEqual([143]);
    expect(c.elsewhere.readLease()).toBe(null);
    await run;
  });
});

describe('the end of a one-ticket run', () => {
  const facts: TicketFacts = {ticket: 't', leaseHeld: false, events: [], completed: false, withOwner: false, known: true, notStarted: null};
  const said = (event: string, ticket = 't'): Partial<TicketFacts> => ({events: [{event, ticket}]});

  test('each outcome of a one-ticket run has its own exit code', () => {
    const cases: [Partial<TicketFacts>, TicketEnd][] = [
      [said('merged'), 'merged'],
      [{completed: true, notStarted: 'not-workable'}, 'merged'],
      [said('owner_review'), 'waiting-for-owner'],
      [{withOwner: true}, 'waiting-for-owner'],
      [{notStarted: 'halted'}, 'waiting-for-owner'],
      [{notStarted: 'not-workable'}, 'waiting-for-owner'],
      [{notStarted: 'not-workable', known: false}, 'failed'],
      [said('set_aside'), 'set-aside'],
      [said('declined'), 'set-aside'],
      [said('merged', 'another'), 'failed'],
      [{notStarted: 'no-time'}, 'failed'],
      [{}, 'failed'],
      [{leaseHeld: true}, 'lease-held'],
    ];
    expect(cases.map(([change]) => ticketEnd({...facts, ...change}))).toEqual(cases.map(([, end]) => end));
    expect(new Set(Object.values(TICKET_EXIT_CODES)).size).toBe(Object.keys(TICKET_EXIT_CODES).length);
    expect(TICKET_EXIT_CODES.merged).toBe(0);
  });
});

describe('the limits of a job', () => {
  test('a run limit past the life of an app token is refused', () => {
    expect(appTokenRefusal('app', 60)).toContain('limits.timeoutMinutes');
    expect(appTokenRefusal('app', 45)).toBe(null);
    expect(appTokenRefusal('env', 600)).toBe(null);
  });

  test('the deadline of the job cuts the worker short, with time left to save its work', () => {
    expect(workerMinutes(45, null, 0)).toBe(45);
    expect(workerMinutes(45, 20 * 60_000, 0)).toBe(20 - SAVE_MINUTES);
    expect(workerMinutes(45, 600 * 60_000, 0)).toBe(45);
  });
});

describe('driveTicket', () => {
  const drive = async (statuses: string[], change: Partial<TicketPorts> = {}, maxRuns = 4) => {
    const rounds: number[] = [];
    const why = await driveTicket(
      {
        held: async () => true,
        halted: () => false,
        workable: () => true,
        fits: () => true,
        minutes: () => 10,
        run: async round => void rounds.push(round),
        status: () => statuses[rounds.length - 1] as never,
        ...change,
      },
      maxRuns
    );
    return {why, rounds};
  };

  test('goes on only while the pull request is still the run\'s to finish, up to the bound', async () => {
    expect(await drive(['fix-round', 'waiting-verify', 'completed'])).toEqual({why: null, rounds: [0, 1, 2]});
    expect(await drive(['fix-round', 'fix-round', 'fix-round'], {}, 2)).toEqual({why: null, rounds: [0, 1]});
  });

  test('says why no worker started', async () => {
    expect((await drive([], {held: async () => false})).why).toBe('halted');
    expect((await drive([], {workable: () => false})).why).toBe('not-workable');
    expect((await drive([], {minutes: () => 0})).why).toBe('no-time');
    expect((await drive([], {fits: () => false})).why).toBe('daily-limit');
  });
});
