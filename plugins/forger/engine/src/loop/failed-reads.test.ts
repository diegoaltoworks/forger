/** What the loop does when a read of git, gh or a file fails or cannot be understood. */

import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import * as crypto from 'crypto';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {memoryStateStore} from '../adapters';
import {mergeConfig} from '../config';
import type {CapturingRunner, CommandRunner, Tracker, TrackerWrite} from '../ports';
import {githubTracker} from '../tracker';
import {setAsideOnTracker} from './aside/hand-over';
import {takenFromChecks} from './ci-proof/read';
import {prNeverStarted} from './ci-start/refused';
import {parseConflict} from './conflict';
import {runDelivery} from './delivery/run';
import {closeSuperseded, formatClosing} from './deps/close';
import {fileDependencyTickets} from './deps/file';
import {readDependencies} from './deps/manifests';
import {planDependencies} from './deps/plan';
import {readNotesLink, readPublished} from './deps/registry';
import {compareSemver, parseSemver} from './deps/version';
import {engineChanges} from './engine-changed';
import {rerunFailedJobs} from './flaky-gate';
import {guardsReport} from './guards';
import {StatusIssueHalt} from './halt-tracker';
import {parseRateLimit} from './infra';
import {RunnerLock} from './lock';
import {textNow} from './owner-review';
import {watchPhases} from './phases/watch';
import {probeHandBack} from './probe-io';
import {dropCheckout, makeOwnedCheckout, processAlive} from './scratch';
import {defaultState, LoopStore} from './state';
import {guardGlobsOf, testGlobsOf} from './ticket-check';
import {readVerdicts} from './verdict-store';
import {parseVerifyRun} from './verify-progress/judgements';
import {fileHash, gcBranches, readInstalled, renderGc} from './worktree';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});
function tmp(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-failed-reads-'));
  dirs.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), {recursive: true});
    writeFileSync(join(root, path), text);
  }
  return root;
}

const down: CommandRunner = () => {
  throw new Error('gh down');
};
const ok = (stdout = '') => ({stdout, stderr: '', exitCode: 0});

describe('a tracker or code host that does not answer', () => {
  test('labels that cannot be read are reported, and the ticket is still labelled and commented', () => {
    const calls: string[] = [];
    const tracker = githubTracker(cmd => {
      calls.push(cmd);
      if (cmd.includes('--json labels')) throw new Error('gh down');
      return '';
    });
    expect(setAsideOnTracker(tracker, 5, 'x', false)).toEqual(['could not read the labels of #5: gh down']);
    expect(calls.some(c => c.startsWith('gh issue comment 5'))).toBe(true);
  });

  test('checks that cannot be read prove no criterion', () => {
    const proofs = [{command: 'bun run check', checks: ['test']}];
    const source = {pr: 5, head: 'abc', base: undefined, configPath: undefined, loaded: proofs};
    expect(takenFromChecks(down, source, [{id: 'c1', text: '`bun run check` exits 0'}])).toEqual({proven: [], proofs});
  });

  test('a pull request gh cannot show is not called never started', () => {
    expect(prNeverStarted(down, 5)).toBe(false);
  });

  test('a run list that fails starts no rerun and says why', () => {
    expect(rerunFailedJobs(down, 'abc')).toEqual({started: false, why: 'the runs on the head could not be listed: gh down'});
  });

  test('a failed job log that cannot be read does not stop the rerun', () => {
    const calls: string[] = [];
    const result = rerunFailedJobs(cmd => {
      calls.push(cmd);
      if (cmd.startsWith('gh run list')) return JSON.stringify([{databaseId: 3, conclusion: 'failure'}]);
      if (cmd.includes('--log-failed')) throw new Error('no log');
      return '';
    }, 'abc');
    expect(result).toEqual({started: true, tests: []});
    expect(calls.some(c => c.startsWith('gh run rerun 3'))).toBe(true);
  });

  test('a pin gh cannot make leaves the new loop issue in use', () => {
    const calls: string[] = [];
    const halt = new StatusIssueHalt(
      githubTracker(cmd => {
        calls.push(cmd);
        if (cmd.startsWith('gh issue pin')) throw new Error('old gh');
        if (cmd.startsWith('gh issue create')) return 'https://github.com/o/r/issues/7\n';
        return cmd.startsWith('gh issue list') ? '[]' : '';
      })
    );
    halt.set('too many failures');
    expect(calls).toContain("gh issue edit 7 --add-label 'halted'");
  });

  test('an owner-reviews ticket whose text cannot be read keeps the text already known', () => {
    const known = '## Merge\n\nowner reviews\n';
    expect(textNow({queue: 'tracker', text: down} as unknown as Tracker, 'issue-5', known)).toBe(known);
  });

  test('a hand back whose label did not land throws and keeps the ticket in the queue', () => {
    const calls: string[] = [];
    const tracker = githubTracker(cmd => (calls.push(cmd), ''));
    expect(() => probeHandBack(tracker, 5, 'probe failed', 'ready-for-agent')).toThrow('issue #5 was not labelled needs-human');
    expect(calls.some(c => c.includes('--remove-label'))).toBe(false);
  });

  test('a merged pull request that cannot be looked up still has its delivery failure filed', () => {
    const root = tmp({'.forger/deliver.json': JSON.stringify({deploy: 'ship', check: 'smoke'})});
    const reasons: (string | null)[] = [];
    const filed: string[] = [];
    runDelivery({
      projectRoot: root,
      base: 'main',
      intakeLabel: 'ready-for-agent',
      ticket: 'issue-9',
      iteration: 1,
      run: cmd => {
        if (cmd.startsWith('gh pr list')) throw new Error('gh down');
        if (cmd.startsWith('git fetch')) throw new Error('offline');
        return '';
      },
      probe: () => ok(),
      tracker: githubTracker(cmd => (filed.push(cmd), cmd.startsWith('gh issue list') ? '[]' : '')),
      emit: (_kind, _iteration, _ticket, reason) => reasons.push(reason),
      halt: () => {},
      warn: () => {},
    });
    expect(reasons).toEqual(['sync: the checkout could not be brought to the merged commit: offline']);
    expect(filed.some(c => c.startsWith('gh issue create'))).toBe(true);
  });

  test('a branch whose tip or pull requests cannot be read is kept', () => {
    const gc = (answer: (cmd: string) => string) =>
      gcBranches(
        cmd => {
          if (cmd.includes('for-each-ref')) return 'feat/issue-9\n';
          return answer(cmd);
        },
        {root: '/r', worktreesDir: '/r/.forger/worktrees'}
      );
    const noTip = gc(cmd => {
      if (cmd.includes('rev-parse')) throw new Error('gone');
      return '';
    });
    expect(renderGc(noTip)).toBe('kept branch feat/issue-9: its tip could not be read');
    const noList = gc(cmd => {
      if (cmd.startsWith('gh pr list')) throw new Error('gh down');
      return cmd.includes('rev-parse') ? 'abc' : '';
    });
    const garbled = gc(cmd => (cmd.includes('rev-parse') ? 'abc' : cmd.startsWith('gh pr list') ? 'not json' : ''));
    for (const report of [noList, garbled]) expect(renderGc(report)).toBe('kept branch feat/issue-9: its pull requests could not be read');
  });

  test('a merged branch is removed even when an open pull request is still listed for it', () => {
    const report = gcBranches(
      cmd => {
        if (cmd.includes('for-each-ref')) return 'feat/issue-9\n';
        if (cmd.includes('rev-parse')) return 'abc';
        if (cmd.startsWith('gh pr list')) return JSON.stringify([{state: 'OPEN', headRefOid: 'abc'}]);
        return '';
      },
      {root: '/r', worktreesDir: '/r/.forger/worktrees'},
      {branch: 'feat/issue-9', mergedHead: 'abc'}
    );
    expect(renderGc(report)).toBe('removed branch feat/issue-9');
  });

  test('a phase watch with an unreadable branch reports no push and no checks', () => {
    const watch = watchPhases(down, {ticket: 'issue-9', baseBranch: 'main', outputDir: tmp(), iteration: 1}, {now: () => 0, every: () => () => {}});
    expect(watch.finish(0, 10_000)).toEqual({build: 10});
  });
});

describe('a file or answer that cannot be understood', () => {
  test('an engine copy that cannot be hashed cannot be checked', () => {
    const outside: CommandRunner = () => {
      throw new Error('not a repository');
    };
    expect(engineChanges(outside, '/no/such/engine', 'hash')).toEqual([expect.stringContaining('cannot be checked')]);
  });

  test('a checkout whose status fails reports no change', () => {
    const run: CommandRunner = cmd => {
      if (cmd.includes('status')) throw new Error('index locked');
      return 'true';
    };
    expect(engineChanges(run, '/engine')).toEqual([]);
  });

  test('a test file that cannot be read names no path', () => {
    expect(guardsReport(['src/a.ts'], ['a.test.ts'], [], ['*.test.ts'], down).tests).toEqual([]);
  });

  test('a rate limit answer that is not JSON or lacks a number reads as unknown', () => {
    expect(parseRateLimit('not json', 'core')).toBeNull();
    expect(parseRateLimit('{"resources":{"core":{"limit":1}}}', 'core')).toBeNull();
  });

  test('a broken state file reads as the default state', () => {
    const store = memoryStateStore();
    store.writeState('{broken');
    expect(new LoopStore(store, join(tmp(), 'HALT')).load()).toEqual(defaultState());
  });

  test('a broken testing pack falls back to the usual test globs and guards', () => {
    const broken = tmp({'.forger/testing.json': '{broken'});
    expect(testGlobsOf(broken)).toEqual(['**/*.test.*', '**/*.spec.*']);
    expect(guardGlobsOf(broken, mergeConfig({}))).toEqual(guardGlobsOf(tmp(), mergeConfig({})));
    expect(testGlobsOf(tmp({'.forger/testing.json': '{"test_paths":["spec/**"]}'}))).toEqual(['spec/**']);
  });

  test('a broken verdict record counts as no record', () => {
    const dir = tmp({'pr-5-abc.json': '{broken'});
    expect(readVerdicts(dir, 5)).toEqual([]);
  });

  test('a verify run value that is not JSON is no verify run', () => {
    expect(parseVerifyRun('{broken')).toBeNull();
  });

  test('a file that cannot be hashed has no hash, and a broken install record is empty', () => {
    const root = tmp({'record.json': '{broken'});
    expect(fileHash(join(root, 'missing'))).toBeNull();
    expect(readInstalled(join(root, 'record.json'))).toEqual({});
  });

  test('a manifest that is not an object is named in the error', () => {
    expect(() => readDependencies(tmp({'package.json': '3'}))).toThrow('cannot read package.json: not an object');
  });

  test('a registry answer with no repository on GitHub links the homepage, and one that is not JSON is an error', () => {
    expect(readNotesLink(() => ok(JSON.stringify({'repository.url': 'git+https://example.org/a.git', homepage: 'https://example.org'})), 'a')).toBe('https://example.org');
    expect(() => readPublished(() => ok('<html>'), 'a')).toThrow('cannot read a from the registry: the answer is not JSON');
  });

  test('a pre-release sorts before its release, and two pre-releases by number', () => {
    const order = (a: string, b: string) => Math.sign(compareSemver(parseSemver(a)!, parseSemver(b)!));
    expect([order('1.0.0', '1.0.0-rc.1'), order('1.0.0-rc.1', '1.0.0'), order('1.0.0-rc.10', '1.0.0-rc.2')]).toEqual([1, -1, 1]);
  });

  test('an advisory no stable release fixes is listed as not measured', () => {
    const published = {versions: ['1.0.0'], time: {'1.0.0': '2030-01-01T00:00:00Z'}, latest: '1.0.0'};
    const result = planDependencies([{name: 'a', dir: '.', version: '1.0.0'}], new Map([['a', published]]), 7, new Date('2030-06-01T00:00:00Z'), [{id: 'GHSA-1', package: 'a', fixed: '2.0.0'}]);
    expect(result.not_measured).toEqual([{what: 'a', why: 'no stable release fixes GHSA-1'}]);
  });

  test('a conflict block with a tradeoff before any option is refused, and wrapped lines are joined', () => {
    const early = parseConflict('tradeoff: none');
    expect(early.ok ? [] : early.problems).toContain('a tradeoff line comes before any option');
    const wrapped = parseConflict(['constraint: a', 'limit', 'measured: 3 s', 'option: keep', 'it', 'tradeoff: slow', 'runs', 'option: drop', 'tradeoff: risk', 'recommend: keep it'].join('\n'));
    expect(wrapped).toMatchObject({ok: true, conflict: {constraint: 'a limit', options: [{text: 'keep it', tradeoff: 'slow runs'}, {text: 'drop', tradeoff: 'risk'}]}});
  });
});

describe('the dependency bot pull requests and tickets', () => {
  test('a manifest that cannot be parsed on the base branch closes nothing', () => {
    const calls: string[] = [];
    const capture: CapturingRunner = cmd => {
      calls.push(cmd);
      if (cmd.startsWith('gh pr list')) return ok(JSON.stringify([{number: 4, title: 'Bump a from 1.0.0 to 1.1.0', author: {login: 'app/dependabot'}, files: [{path: 'package.json'}]}]));
      if (cmd.startsWith('git ls-tree')) return ok('package.json\n');
      if (cmd.startsWith('git show')) return ok('{broken');
      return ok();
    };
    const closing = closeSuperseded({capture, tracker: githubTracker(() => '[]'), baseBranch: 'main', botLogins: ['app/dependabot']});
    expect(closing).toEqual({closed: [], error: null});
    expect(calls.some(c => c.startsWith('git show'))).toBe(true);
    expect(calls.some(c => c.startsWith('gh pr close'))).toBe(false);
  });

  test('what was closed is listed with what made the bump', () => {
    expect(formatClosing({closed: [{pr: 4, name: 'a', version: '1.1.0', by: '#3'}]})).toBe('Closed:\n  #4 a 1.1.0 (made by #3)');
  });

  test('a repository that already has the dependencies label is not given it again', () => {
    const writes: TrackerWrite['kind'][] = [];
    const tracker = {
      queue: 'tracker',
      tickets: () => [],
      repoLabels: () => ['Dependencies'],
      apply: (write: TrackerWrite) => (writes.push(write.kind), ok('https://github.com/o/r/issues/8\n')),
    } as unknown as Tracker;
    const filing = fileDependencyTickets(
      {tracker, capture: () => ok('[]'), baseBranch: 'main', botLogins: [], intakeLabel: 'ready-for-agent', maxTickets: 5, audit: null} as unknown as Parameters<typeof fileDependencyTickets>[0],
      {bumps: [{name: 'a', target: '1.1.0', in: [{dir: '.', version: '1.0.0'}]}], majors: []} as unknown as Parameters<typeof fileDependencyTickets>[1]
    );
    expect(writes).toEqual(['file']);
    expect(filing.filed.map(f => f.ticket)).toEqual([8]);
  });
});

describe('the lock and the scratch folders', () => {
  test('a lock file that appears unreadable is taken over, unless another live runner holds it', () => {
    const root = tmp();
    const file = join(root, 'lock');
    symlinkSync(join(root, 'target'), file);
    const lock = new RunnerLock(file, 11, () => true);
    const holder = spyOn(lock, 'holder').mockReturnValue(22);
    expect(lock.acquire()).toEqual({ok: false, holder: 22});
    holder.mockRestore();
    expect(lock.acquire().ok).toBe(true);
    expect(readFileSync(file, 'utf-8')).toBe('11');
  });

  test('an engine record that is not JSON names no folder', () => {
    const root = tmp();
    const lock = new RunnerLock(join(root, 'lock'), 11, () => true, '/engine');
    lock.acquire();
    writeFileSync(join(root, 'lock.engine'), '{broken');
    expect(lock.holderFolder()).toBeNull();
  });

  test('a process is alive when it can be signalled or belongs to another user', () => {
    const kill = spyOn(process, 'kill');
    const failing = (code: string) => () => {
      throw Object.assign(new Error(code), {code});
    };
    try {
      kill.mockImplementation(() => true);
      expect(processAlive(5)).toBe(true);
      kill.mockImplementation(failing('EPERM'));
      expect(processAlive(5)).toBe(true);
      kill.mockImplementation(failing('ESRCH'));
      expect(processAlive(5)).toBe(false);
    } finally {
      kill.mockRestore();
    }
  });

  test('a checkout folder that cannot be made leaves no owner marker', () => {
    const root = tmp();
    const bytes = spyOn(crypto, 'randomBytes').mockImplementation((() => Buffer.from('abcdef')) as unknown as typeof crypto.randomBytes);
    try {
      mkdirSync(join(root, 'verify-1-616263646566'));
      expect(() => makeOwnedCheckout(root, 'verify-1-')).toThrow('EEXIST');
    } finally {
      bytes.mockRestore();
    }
    expect(readdirSync(root)).toEqual(['verify-1-616263646566']);
  });

  test('a checkout git cannot list or prune is still removed', () => {
    const dir = makeOwnedCheckout(tmp(), 'verify-1-');
    dropCheckout(down, dir);
    expect(() => readFileSync(dir)).toThrow('ENOENT');
  });
});
