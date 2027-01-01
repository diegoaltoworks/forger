import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {journeysOf, runJourneysCheck, updateJourneyTimes} from './run';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function repo(config: object | null): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-journeys-'));
  dirs.push(root);
  if (config !== null) {
    mkdirSync(join(root, '.forger'));
    writeFileSync(join(root, '.forger', 'journeys.json'), JSON.stringify(config));
  }
  return root;
}

const j = (name: string, command: string) => ({name, command, paths: ['src/**']});

/** Canned shell: a command's exit status by the journey command it wraps; records every call. */
function shell(exits: Record<string, number>, calls: string[] = []): CommandRunner {
  return cmd => {
    calls.push(cmd);
    if (cmd.startsWith('setsid')) return 'forger-journey-pid:4242\n';
    if (cmd.startsWith('kill')) return '';
    const hit = Object.keys(exits).find(c => cmd.includes(c));
    return `some output\nforger-journey-exit:${hit === undefined ? 0 : exits[hit]}\n`;
  };
}

describe('runJourneysCheck', () => {
  test('a journey whose command exits non-zero is a finding that names it', () => {
    const root = repo({journeys: [j('sign up', 'run-signup'), j('checkout', 'run-checkout')]});
    const {findings} = runJourneysCheck(root, shell({'run-signup': 3}));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({opinion: 'journeys.pass', rule: 'journey-failed'});
    expect(findings[0]?.detail).toContain('"sign up" exited 3');
    expect(findings[0]?.detail).toContain('some output');
  });

  test('every journey passing is no finding', () => {
    const root = repo({journeys: [j('a', 'run-a'), j('b', 'run-b')]});
    writeFileSync(join(root, '.forger', 'journeys-baseline.json'), JSON.stringify({a: 60, b: 60}));
    expect(runJourneysCheck(root, shell({}))).toMatchObject({findings: [], gaps: []});
  });

  test('an entry with no command is a config error that names the entry', () => {
    const root = repo({journeys: [{name: 'sign up', paths: ['src/**']}]});
    expect(() => runJourneysCheck(root, shell({}))).toThrow('journeys[0] ("sign up") needs a "command"');
  });

  test('an empty journeys list is a gap, not a pass', () => {
    const calls: string[] = [];
    const out = runJourneysCheck(repo({journeys: [], start: 'serve'}), shell({}, calls));
    expect(out.findings).toEqual([]);
    expect(out.gaps).toEqual([{file: '.forger/journeys.json', opinion: 'journeys.named', modality: 'SHOULD', detail: 'no journey is named'}]);
    expect(calls).toEqual([]);
  });

  test('the app is stopped after the run even when a journey fails', () => {
    const calls: string[] = [];
    const root = repo({journeys: [j('a', 'run-a')], start: 'serve', ready: 'curl -f localhost'});
    const {findings} = runJourneysCheck(root, shell({'run-a': 1}, calls));
    expect(findings).toHaveLength(1);
    expect(calls[0]).toStartWith('setsid');
    expect(calls.at(-1)).toContain('kill -TERM -- -4242');
  });

  test('the app is stopped when the runner throws', () => {
    const calls: string[] = [];
    const root = repo({journeys: [j('a', 'run-a')], start: 'serve'});
    const run: CommandRunner = cmd => {
      calls.push(cmd);
      if (cmd.startsWith('setsid')) return 'forger-journey-pid:7\n';
      if (cmd.includes('run-a')) throw new Error('boom');
      return '';
    };
    expect(() => runJourneysCheck(root, run)).toThrow('boom');
    expect(calls.at(-1)).toContain('kill -TERM -- -7');
  });

  test('an app that is never ready is one finding, no journey runs, and it is stopped', () => {
    const calls: string[] = [];
    const root = repo({journeys: [j('a', 'run-a')], start: 'serve', ready: 'check-up', ready_seconds: 5});
    const run: CommandRunner = cmd => {
      calls.push(cmd);
      if (cmd.startsWith('setsid')) return 'forger-journey-pid:9\n';
      return cmd.includes('check-up') ? 'forger-journey-exit:1\n' : '';
    };
    const {findings} = runJourneysCheck(root, run);
    expect(findings.map(f => f.rule)).toEqual(['app-not-ready']);
    expect(calls.some(c => c.includes('run-a'))).toBe(false);
    expect(calls.at(-1)).toContain('kill');
  });

  test('an app whose start reports no pid is a finding', () => {
    const root = repo({journeys: [j('a', 'run-a')], start: 'serve'});
    expect(runJourneysCheck(root, () => '').findings.map(f => f.rule)).toEqual(['app-cannot-start']);
  });

  test('a journey the shell could not start is reported as such', () => {
    const root = repo({journeys: [j('a', 'run-a')]});
    expect(runJourneysCheck(root, shell({'run-a': 127})).findings.map(f => f.rule)).toEqual(['journey-cannot-start']);
  });

  test('a missing config is an error, never a pass', () => {
    expect(() => runJourneysCheck(repo(null), shell({}))).toThrow('not found');
  });
});

describe('journeysOf', () => {
  test('is empty without the pack and lists the named journeys with it', () => {
    expect(journeysOf(repo(null))).toEqual([]);
    expect(journeysOf(repo({journeys: [j('a', 'x')]})).map(x => x.name)).toEqual(['a']);
  });
});

describe('journey timing', () => {
  const withTimes = (config: object, times: object | null): string => {
    const root = repo(config);
    if (times !== null) writeFileSync(join(root, '.forger', 'journeys-baseline.json'), JSON.stringify(times));
    return root;
  };
  /** A clock that moves by the next step on every reading: a journey reads it twice. */
  const clockOf = (...seconds: number[]) => {
    let now = 0;
    let reads = 0;
    return () => {
      if (reads++ % 2 === 1) now += (seconds[Math.floor(reads / 2) - 1] ?? 0) * 1000;
      return now;
    };
  };

  test("a journey's duration is measured with the injected clock", () => {
    const root = withTimes({journeys: [j('a', 'run-a'), j('b', 'run-b')]}, {a: 5, b: 5});
    const out = runJourneysCheck(root, shell({}), clockOf(4.25, 7));
    expect(out.timings).toEqual([{name: 'a', seconds: 4.25}, {name: 'b', seconds: 7}]);
  });

  test('a journey slower than its record by more than the tolerance is a finding with both numbers', () => {
    const root = withTimes({journeys: [j('sign up', 'run-a')]}, {'sign up': 10});
    const {findings} = runJourneysCheck(root, shell({}), clockOf(15.5, 15.5, 15.5));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({opinion: 'journeys.timed', rule: 'journey-slower'});
    expect(findings[0]?.detail).toContain('"sign up"');
    expect(findings[0]?.detail).toContain('15.5s');
    expect(findings[0]?.detail).toContain('10s');
  });

  test('a journey within the tolerance has no finding', () => {
    const root = withTimes({journeys: [j('a', 'run-a')]}, {a: 10});
    expect(runJourneysCheck(root, shell({}), clockOf(15))).toMatchObject({findings: [], gaps: []});
    const tight = withTimes({journeys: [j('a', 'run-a')], time_tolerance: 0.1}, {a: 10});
    expect(runJourneysCheck(tight, shell({}), clockOf(11.5, 11.5, 11.5)).findings).toHaveLength(1);
  });

  test('a journey with no recorded time is a gap', () => {
    const root = withTimes({journeys: [j('a', 'run-a')]}, null);
    const out = runJourneysCheck(root, shell({}), clockOf(3));
    expect(out.findings).toEqual([]);
    expect(out.gaps).toHaveLength(1);
    expect(out.gaps[0]).toMatchObject({opinion: 'journeys.timed', modality: 'SHOULD'});
    expect(out.gaps[0]?.detail).toContain('check journeys --update');
  });

  test('a failing journey is a finding and has no time verdict', () => {
    const root = withTimes({journeys: [j('a', 'run-a')]}, {a: 1});
    const out = runJourneysCheck(root, shell({'run-a': 2}), clockOf(99));
    expect(out.findings.map(f => f.rule)).toEqual(['journey-failed']);
    expect(out.timings).toEqual([{name: 'a', seconds: null}]);
  });

  test('update refuses a slower time without --slower', () => {
    const root = withTimes({journeys: [j('a', 'run-a')]}, {a: 2});
    const refused = updateJourneyTimes(root, shell({}), false, clockOf(9));
    expect(refused.moved).toEqual([]);
    expect(refused.refused[0]).toContain('--slower');
    expect(JSON.parse(readFileSync(join(root, '.forger', 'journeys-baseline.json'), 'utf-8'))).toEqual({a: 2});
    const loosened = updateJourneyTimes(root, shell({}), true, clockOf(9));
    expect(loosened.loosened).toEqual(['a']);
    expect(JSON.parse(readFileSync(join(root, '.forger', 'journeys-baseline.json'), 'utf-8'))).toEqual({a: 9});
  });

  test('update records a new and a faster time', () => {
    const root = withTimes({journeys: [j('a', 'run-a'), j('b', 'run-b')]}, {a: 8});
    const out = updateJourneyTimes(root, shell({}), false, clockOf(3, 4));
    expect(out.moved).toEqual(['a', 'b']);
    expect(JSON.parse(readFileSync(join(root, '.forger', 'journeys-baseline.json'), 'utf-8'))).toEqual({a: 3, b: 4});
  });

  test('each journey runs once for a run of the check', () => {
    const calls: string[] = [];
    runJourneysCheck(withTimes({journeys: [j('a', 'run-a')]}, {a: 1}), shell({}, calls), clockOf(1));
    expect(calls.filter(c => c.includes('run-a'))).toHaveLength(1);
  });

  const runsOf = (calls: string[]) => calls.filter(c => c.includes('run-a')).length;

  test('a journey that is over its time once and then within it passes', () => {
    const calls: string[] = [];
    const out = runJourneysCheck(withTimes({journeys: [j('a', 'run-a')]}, {a: 10}), shell({}, calls), clockOf(16, 11));
    expect(out).toEqual({findings: [], gaps: [], timings: [{name: 'a', seconds: 11, slow: [16]}]});
    expect(runsOf(calls)).toBe(2);
  });

  test('a journey that is over its time at each try fails and prints each time', () => {
    const calls: string[] = [];
    const {findings} = runJourneysCheck(withTimes({journeys: [j('a', 'run-a')]}, {a: 10}), shell({}, calls), clockOf(16, 18.5, 17, 1));
    expect(findings.map(f => f.detail)).toEqual(['journey "a" took 16s, 18.5s, 17s, each more than 50% over its recorded 10s']);
    expect(runsOf(calls)).toBe(3);
  });

  test('a journey within its time is measured once', () => {
    const calls: string[] = [];
    const out = runJourneysCheck(withTimes({journeys: [j('a', 'run-a')]}, {a: 10}), shell({}, calls), clockOf(15));
    expect(out.timings).toEqual([{name: 'a', seconds: 15}]);
    expect(runsOf(calls)).toBe(1);
  });

  test('a journey that fails when it is measured again is a failed journey', () => {
    let runs = 0;
    const run: CommandRunner = () => `forger-journey-exit:${runs++}\n`;
    const out = runJourneysCheck(withTimes({journeys: [j('a', 'run-a')]}, {a: 10}), run, clockOf(16, 11));
    expect(out.findings.map(f => f.rule)).toEqual(['journey-failed']);
    expect(out.timings).toEqual([{name: 'a', seconds: null, slow: [16]}]);
    expect(runs).toBe(2);
  });

  test('an update measures a slower journey once', () => {
    const calls: string[] = [];
    updateJourneyTimes(withTimes({journeys: [j('a', 'run-a')]}, {a: 1}), shell({}, calls), true, clockOf(9, 1));
    expect(runsOf(calls)).toBe(1);
  });
});
