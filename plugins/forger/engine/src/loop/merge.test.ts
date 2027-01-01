import {afterAll, describe, expect, test} from 'bun:test';

import {mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner, Tracker, TrackerWrite} from '../ports';
import {mergePr, mergeStep, standingSendBack} from './merge';
import {checksConclusion, failingChecks, namedChecks, type PrFact} from './pr-checks';
import type {VerdictRecord} from './verify-input';

const VIEW = 'gh pr view 9 --json number,state,mergedAt,statusCheckRollup,headRefOid';
const MERGE = 'gh pr merge 9 --squash --delete-branch --match-head-commit abc1234def';
const BASE = 'gh pr view 9 --json baseRefName --jq .baseRefName';

const HEAD = 'abc1234def';

function record(decision: VerdictRecord['decision'], head = HEAD): VerdictRecord {
  return {
    pr: 9,
    head,
    ticket: 'issue-9',
    verifier: 'm',
    decision,
    entries: [
      {criterion: 'c1', verdict: 'met', evidence: []},
      {criterion: 'c2', verdict: decision === 'block' ? 'not_met' : decision === 'unclear' ? 'cannot_tell' : 'met', evidence: []},
    ],
    problems: [],
    at: '2026-01-01T00:00:00Z',
  };
}

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function verdictsDir(...records: VerdictRecord[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'forger-verdicts-'));
  dirs.push(dir);
  for (const [i, r] of records.entries()) writeFileSync(join(dir, `pr-${r.pr}-${r.head}${i}.json`), JSON.stringify(r));
  return dir;
}

type Check = 'SUCCESS' | 'FAILURE' | 'PENDING';

function prJson(state: string, checks: Check[]): string {
  return JSON.stringify({
    number: 9,
    headRefOid: HEAD,
    state,
    mergedAt: state === 'MERGED' ? '2026-01-01T00:00:00Z' : null,
    statusCheckRollup: checks.map((c, i) => ({
      __typename: 'CheckRun',
      name: `check-${i}`,
      status: c === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED',
      conclusion: c === 'PENDING' ? '' : c,
    })),
  });
}

/** A gh stub whose PR reads each rollup in turn, the last one sticking; merged once `gh pr merge` ran. */
function fakeGh(rollups: Check[][], base = 'main\n'):{run: CommandRunner; calls: string[]} {
  const calls: string[] = [];
  let reads = 0;
  let merged = false;
  const run: CommandRunner = cmd => {
    calls.push(cmd);
    if (cmd.includes('.github/workflows')) return '.github/workflows/ci.yml';
    if (cmd === BASE) return base;
    if (cmd === MERGE) {
      merged = true;
      return '';
    }
    if (cmd === VIEW) {
      const checks = rollups[Math.min(reads++, rollups.length - 1)];
      return prJson(merged ? 'MERGED' : 'OPEN', checks!);
    }
    return '';
  };
  return {run, calls};
}

const noSleep = async () => {};
const opts = {pr: 9, baseBranch: 'main', verdictsDir: verdictsDir(record('pass')), timeoutMs: 30_000, pollMs: 10_000, sleep: noSleep};

describe('mergePr', () => {
  test('merge waits for a required check that is missing from the rollup', async () => {
    const waiting = fakeGh([['SUCCESS'], ['SUCCESS', 'PENDING'], ['SUCCESS', 'SUCCESS']]);
    const done = await mergePr(waiting.run, {...opts, requiredChecks: ['check-1']});
    expect(done).toMatchObject({merged: true, checks: 'success'});
    expect(waiting.calls.filter(c => c === VIEW).length).toBeGreaterThan(3);

    const never = fakeGh([['SUCCESS']]);
    const refused = await mergePr(never.run, {...opts, requiredChecks: ['check-1']});
    expect(refused).toMatchObject({merged: false, checks: 'pending'});
    expect(refused.reason).toBe('checks still pending after 30s; required checks not posted: check-1');
    expect(never.calls).not.toContain(MERGE);
  });

  test('merge names the verified head commit', async () => {
    const {run, calls} = fakeGh([['SUCCESS']]);
    await mergePr(run, opts);
    expect(calls.filter(c => c.startsWith('gh pr merge'))).toEqual([MERGE]);
  });

  test('merge refuses a pull request whose base is not the base branch', async () => {
    const {run, calls} = fakeGh([['SUCCESS']], 'release\n');
    const r = await mergePr(run, opts);
    expect(r.merged).toBe(false);
    expect(r.reason).toBe('PR #9 targets release, not the base branch main');
    expect(calls).not.toContain(MERGE);
  });

  test('merge refuses a pull request whose base cannot be read', async () => {
    const {run, calls} = fakeGh([['SUCCESS']], '');
    const r = await mergePr(run, opts);
    expect(r.reason).toBe('PR #9 targets an unreadable base, not the base branch main');
    expect(calls).not.toContain(MERGE);
  });

  test('every check passed: merges by squash', async () => {
    const {run, calls} = fakeGh([['SUCCESS', 'SUCCESS']]);
    const r = await mergePr(run, opts);
    expect(r).toEqual({pr: 9, merged: true, checks: 'success', failing_checks: [], reason: null});
    expect(calls).toContain(MERGE);
  });

  test('one check failed: refuses and names it, never merges', async () => {
    const {run, calls} = fakeGh([['SUCCESS', 'FAILURE']]);
    const r = await mergePr(run, opts);
    expect(r).toEqual({pr: 9, merged: false, checks: 'failure', failing_checks: ['check-1'], reason: 'failing checks: check-1'});
    expect(calls).not.toContain(MERGE);
  });

  test('pending then passed: waits, then merges', async () => {
    const {run, calls} = fakeGh([[], ['PENDING'], ['SUCCESS']]);
    const slept: number[] = [];
    const r = await mergePr(run, {...opts, sleep: async ms => void slept.push(ms)});
    expect(r.merged).toBe(true);
    expect(slept).toEqual([10_000, 10_000]);
    expect(calls.filter(c => c === MERGE)).toHaveLength(1);
  });

  test('still pending at the timeout: refuses, never merges', async () => {
    const {run, calls} = fakeGh([['PENDING']]);
    const r = await mergePr(run, opts);
    expect(r).toMatchObject({merged: false, checks: 'pending', reason: 'checks still pending after 30s'});
    expect(calls).not.toContain(MERGE);
  });

  test('a merge gh did not carry out is reported, not assumed', async () => {
    const calls: string[] = [];
    const run: CommandRunner = cmd => {
      calls.push(cmd);
      if (cmd === BASE) return 'main\n';
      return cmd === VIEW ? prJson('OPEN', ['SUCCESS']) : '';
    };
    const r = await mergePr(run, opts);
    expect(r).toMatchObject({merged: false, reason: 'gh pr merge did not merge PR #9'});
  });
});

describe('mergeStep', () => {
  const pr = (over: Partial<PrFact>): PrFact => ({
    number: 9,
    state: 'OPEN',
    merged: false,
    checks: 'success',
    checks_ok: true,
    failing_checks: [],
    head: 'h1',
    ...over,
  });

  test('an unreadable PR is refused', () => expect(mergeStep(null, [], 0, 1)).toEqual({action: 'refuse', reason: 'cannot read the PR'}));
  test('a closed PR is refused', () => expect(mergeStep(pr({state: 'CLOSED'}), [], 0, 1)).toEqual({action: 'refuse', reason: 'PR #9 is closed'}));
  test('an already merged PR is done', () => expect(mergeStep(pr({state: 'MERGED', merged: true}), [], 0, 1)).toEqual({action: 'done'}));
  test('a repo without CI merges on the local gates', () => expect(mergeStep(pr({checks: 'none'}), [record('pass', 'h1')], 0, 1)).toEqual({action: 'merge'}));
});

describe('mergeStep on the verdict (ADR 0010)', () => {
  const pr: PrFact = {number: 9, state: 'OPEN', merged: false, checks: 'success', checks_ok: true, failing_checks: [], head: HEAD};
  const cases: {name: string; records: VerdictRecord[]; head?: string | null; reason: string | null}[] = [
    {name: 'pass merges', records: [record('pass')], reason: null},
    {name: 'block refuses and names the criteria not met', records: [record('block')], reason: 'the verdict blocks the merge; criteria not met: c2 (not_met)'},
    {name: 'unclear refuses and names the criteria', records: [record('unclear')], reason: 'the verdict is unclear and blocks the merge; criteria not met: c2 (cannot_tell)'},
    {name: 'a missing record refuses', records: [], reason: 'no verdict recorded for the PR head; run verify first'},
    {name: 'a stale record refuses', records: [record('pass', 'older999')], reason: 'the verdict is stale: it was made for an earlier head, not abc1234; run verify again'},
    {name: 'a PR whose head is unknown refuses', records: [record('pass')], head: null, reason: 'cannot tell the PR head, so no verdict can be matched to it'},
  ];
  for (const c of cases) {
    test(c.name, () => {
      const head = c.head === undefined ? HEAD : c.head;
      const step = mergeStep({...pr, head}, c.records, 0, 1);
      expect(step).toEqual(c.reason === null ? {action: 'merge'} : {action: 'refuse', reason: c.reason});
    });
  }

  test('pending checks wait before the verdict is read', () => {
    expect(mergeStep({...pr, checks: 'pending'}, [], 0, 1)).toEqual({action: 'wait'});
  });
});

describe('mergePr on the verdict', () => {
  test('a block never reaches gh pr merge', async () => {
    const {run, calls} = fakeGh([['SUCCESS']]);
    const r = await mergePr(run, {...opts, verdictsDir: verdictsDir(record('block'))});
    expect(r).toMatchObject({merged: false, reason: 'the verdict blocks the merge; criteria not met: c2 (not_met)'});
    expect(calls).not.toContain(MERGE);
  });

  test('no verdicts directory refuses', async () => {
    const {run, calls} = fakeGh([['SUCCESS']]);
    const r = await mergePr(run, {...opts, verdictsDir: join(tmpdir(), 'forger-no-such-dir')});
    expect(r.merged).toBe(false);
    expect(calls).not.toContain(MERGE);
  });
});

describe('mergePr on a tracker that names tickets by a key in the title', () => {
  test('verify and merge refuse a Jira ticket\'s pull request whose body holds a closing reference', async () => {
    const {run, calls} = fakeGh([['SUCCESS']]);
    const withBody: CommandRunner = cmd => (cmd === 'gh pr view 9 --json body,url' ? JSON.stringify({body: 'what it does\n\nCloses #12\n'}) : run(cmd));
    const r = await mergePr(withBody, {...opts, ticketNaming: 'key-in-title', verdictsDir: verdictsDir(record('pass'))});
    expect(r.merged).toBe(false);
    expect(r.reason).toContain('"Closes #12"');
    expect(calls).not.toContain(MERGE);
  });

  test('a body with no closing reference merges as before', async () => {
    const {run} = fakeGh([['SUCCESS'], ['SUCCESS']]);
    const withBody: CommandRunner = cmd => (cmd === 'gh pr view 9 --json body,url' ? JSON.stringify({body: 'what it does\n'}) : run(cmd));
    const r = await mergePr(withBody, {...opts, ticketNaming: 'key-in-title', verdictsDir: verdictsDir(record('pass'))});
    expect(r).toMatchObject({merged: true, reason: null});
  });
});

describe('several runs of one check', () => {
  const run = (conclusion: string | null, startedAt?: string, workflowName = 'CI') => ({
    __typename: 'CheckRun',
    name: 'gates',
    workflowName,
    status: conclusion ? 'COMPLETED' : 'IN_PROGRESS',
    conclusion,
    startedAt,
  });
  const EARLIER = '2026-01-01T00:00:00Z';
  const LATER = '2026-01-01T00:05:00Z';

  test('a cancelled run superseded by a later passing run of the same check is not a failing check', () => {
    const rollup = [run('SUCCESS', LATER), run('CANCELLED', EARLIER)];
    expect(checksConclusion(rollup, true)).toBe('success');
    expect(namedChecks(rollup)).toEqual([{name: 'gates', result: 'passed'}]);
    expect(failingChecks(rollup)).toEqual([]);
  });

  test('the latest run of a check that failed is a failing check, whatever earlier runs did', () => {
    const rollup = [run('SUCCESS', EARLIER), run('FAILURE', LATER), run('CANCELLED', EARLIER)];
    expect(checksConclusion(rollup, true)).toBe('failure');
    expect(namedChecks(rollup)).toEqual([{name: 'gates', result: 'failed'}]);
    expect(failingChecks(rollup)).toEqual(['gates']);
  });

  test('a later run still going replaces an earlier cancelled one', () => {
    expect(checksConclusion([run('CANCELLED', EARLIER), run(null, LATER)], true)).toBe('pending');
  });

  test('a run with no start time neither replaces a run nor is replaced', () => {
    expect(failingChecks([run('FAILURE'), run('SUCCESS', LATER)])).toEqual(['gates']);
    expect(failingChecks([run('FAILURE', EARLIER), run('SUCCESS')])).toEqual(['gates']);
    expect(failingChecks([run('FAILURE', '0001-01-01T00:00:00Z'), run('SUCCESS', LATER)])).toEqual(['gates']);
  });

  test('a job of the same name in another workflow is another check', () => {
    expect(failingChecks([run('FAILURE', EARLIER, 'Release'), run('SUCCESS', LATER, 'CI')])).toEqual(['gates']);
  });

  test('runs that started together all count', () => {
    expect(failingChecks([run('FAILURE', LATER), run('SUCCESS', LATER)])).toEqual(['gates']);
  });
});

describe('a refused merge and the owner-review label', () => {
  const HEAD_REF = 'gh pr view 9 --json headRefName --jq .headRefName';
  const LABEL = 'gh pr edit 9 --add-label owner-review';

  function labelling(rollup: Check[]) {
    const gh = fakeGh([rollup]);
    const writes: TrackerWrite[] = [];
    const run: CommandRunner = cmd => (cmd === HEAD_REF ? 'feat/issue-4\n' : gh.run(cmd));
    const tracker = {
      state: () => ({state: 'OPEN', closedBy: []}),
      labels: () => [],
      apply: ((w: TrackerWrite) => {
        writes.push(w);
        return '';
      }) as Tracker['apply'],
    };
    const options = {...opts, delivered: {tracker: () => tracker, intakeLabel: 'ready-for-agent'}};
    return {run, calls: gh.calls, writes, options};
  }

  test('an owner-review refusal labels the pull request and the issue', async () => {
    const {run, calls, writes, options} = labelling(['SUCCESS']);
    const r = await mergePr(run, {...options, mode: 'owner reviews'});
    expect(r.merged).toBe(false);
    expect(calls).toContain(LABEL);
    expect(calls).not.toContain(MERGE);
    expect(writes).toEqual([{kind: 'labels', ticket: 4, add: ['owner-review'], remove: []}]);
  });

  const SENT_BACK = [{event: 'sent_back', ticket: 'issue-4', reason: 'PR #9: the wording is wrong', head: HEAD}];
  const HEAD_NOW = 'gh pr view 9 --json state,headRefName,headRefOid';
  const viewAt = (run: CommandRunner, head: string): CommandRunner => cmd => (cmd === HEAD_NOW ? JSON.stringify({state: 'OPEN', headRefName: 'feat/issue-4', headRefOid: head}) : run(cmd));

  test('merge leaves the labels of a sent-back pull request alone', async () => {
    const {run, calls, writes, options} = labelling(['SUCCESS']);
    const at = viewAt(run, HEAD);
    const r = await mergePr(at, {...options, mode: 'owner reviews', sentBack: () => standingSendBack(at, SENT_BACK, 9)});
    expect(r.merged).toBe(false);
    expect(r.reason).toContain('waits for a worker: the wording is wrong');
    expect(calls).not.toContain(LABEL);
    expect(calls).not.toContain(MERGE);
    expect(writes).toEqual([]);
  });

  test('a sent-back pull request with a new head is handed to the owner again', async () => {
    const {run, calls, writes, options} = labelling(['SUCCESS']);
    const at = viewAt(run, 'fff9999');
    const r = await mergePr(at, {...options, mode: 'owner reviews', sentBack: () => standingSendBack(at, SENT_BACK, 9)});
    expect(r.held).toBe(true);
    expect(calls).toContain(LABEL);
    expect(writes).toEqual([{kind: 'labels', ticket: 4, add: ['owner-review'], remove: []}]);
  });

  test('a pull request that cannot be read after a send-back is refused and not labelled', async () => {
    const {run, calls, writes, options} = labelling(['SUCCESS']);
    const r = await mergePr(run, {...options, mode: 'owner reviews', sentBack: () => standingSendBack(run, SENT_BACK, 9)});
    expect(r.reason).toStartWith('cannot read the PR');
    expect(calls).not.toContain(LABEL);
    expect(writes).toEqual([]);
  });

  test('a guard-file hold labels the pull request and the issue', async () => {
    const {run, calls, writes, options} = labelling(['SUCCESS']);
    const r = await mergePr(run, {...options, guardFiles: () => ['.github/workflows/ci.yml']});
    expect(r.merged).toBe(false);
    expect(calls).toContain(LABEL);
    expect(calls).not.toContain(MERGE);
    expect(writes).toEqual([{kind: 'labels', ticket: 4, add: ['owner-review'], remove: []}]);
  });

  test('a hold for an unreadable diff labels the pull request and the issue', async () => {
    const {run, calls, writes, options} = labelling(['SUCCESS']);
    const r = await mergePr(run, {
      ...options,
      guardFiles: () => {
        throw new Error('no diff');
      },
    });
    expect(r.merged).toBe(false);
    expect(r.reason).toContain('could not be read');
    expect(calls).toContain(LABEL);
    expect(writes).toEqual([{kind: 'labels', ticket: 4, add: ['owner-review'], remove: []}]);
  });

  test('a refusal for a failed check labels nothing', async () => {
    const {run, calls, writes, options} = labelling(['FAILURE']);
    const r = await mergePr(run, options);
    expect(r.reason).toBe('failing checks: check-0');
    expect(calls.filter(c => c.includes('--add-label'))).toEqual([]);
    expect(writes).toEqual([]);
  });
});

describe('the ticket of a merged PR', () => {
  /** The gh stub of a green PR from the ticket's branch, with a tracker that records its writes. */
  function delivery(defaultBranch: string, over: {rollup?: Check[]; failing?: boolean; state?: string} = {}) {
    const gh = fakeGh([over.rollup ?? ['SUCCESS']], 'develop\n');
    const writes: TrackerWrite[] = [];
    const run: CommandRunner = cmd => {
      if (cmd.startsWith('gh repo view')) return `${defaultBranch}\n`;
      if (cmd === 'gh pr view 9 --json baseRefName,headRefName,url') return JSON.stringify({baseRefName: 'develop', headRefName: 'feat/issue-4', url: 'https://example.test/pull/9'});
      return gh.run(cmd);
    };
    const tracker = {
      state: () => ({state: over.state ?? 'OPEN', closedBy: []}),
      labels: () => ['ready-for-agent', 'needs-human', 'P1', 'merged'],
      apply: ((w: TrackerWrite) => {
        if (over.failing && w.kind === 'close') throw new Error('no permission');
        writes.push(w);
        return '';
      }) as Tracker['apply'],
    };
    const options = {...opts, baseBranch: 'develop', ticketNaming: 'closing-reference' as const, delivered: {tracker: () => tracker, intakeLabel: 'ready-for-agent'}};
    return {run, writes, options};
  }

  test('merge into a base that is not the default branch closes the ticket and removes its loop labels', async () => {
    const {run, writes, options} = delivery('main');
    const r = await mergePr(run, options);
    expect(r.merged).toBe(true);
    expect(r.ticket_warning).toBeUndefined();
    expect(writes.map(w => w.kind)).toEqual(['createLabel', 'labels', 'close', 'labels']);
    expect(writes[1]).toEqual({kind: 'labels', ticket: 4, add: ['merged'], remove: []});
    expect(writes[2]).toEqual({kind: 'close', ticket: 4, comment: 'Merged into `develop` by https://example.test/pull/9.'});
    expect(writes[3]).toEqual({kind: 'labels', ticket: 4, add: [], remove: ['ready-for-agent', 'needs-human']});
  });

  test('a ticket label that already exists does not stop the close', async () => {
    const {run, writes, options} = delivery('main');
    const tracker = options.delivered.tracker();
    const apply = ((w: TrackerWrite) => {
      if (w.kind === 'createLabel') throw new Error('already exists');
      return tracker.apply(w);
    }) as Tracker['apply'];
    const r = await mergePr(run, {...options, delivered: {...options.delivered, tracker: () => ({...tracker, apply})}});
    expect(r.ticket_warning).toBeUndefined();
    expect(writes.map(w => w.kind)).toEqual(['labels', 'close', 'labels']);
  });

  test('a base branch that cannot be read is not merged into', async () => {
    const gh = fakeGh([['SUCCESS']]);
    const run: CommandRunner = cmd => {
      if (cmd === BASE) throw new Error('gh down');
      return gh.run(cmd);
    };
    const r = await mergePr(run, opts);
    expect(r.merged).toBe(false);
    expect(gh.calls).not.toContain(MERGE);
  });

  test('merge into the default branch leaves the closing to the code host and writes nothing more', async () => {
    const {run, writes, options} = delivery('develop');
    expect((await mergePr(run, options)).merged).toBe(true);
    expect(writes).toEqual([]);
  });

  test('a PR that did not merge closes nothing', async () => {
    const {run, writes, options} = delivery('main', {rollup: ['FAILURE']});
    expect((await mergePr(run, options)).merged).toBe(false);
    expect(writes).toEqual([]);
  });

  test('a ticket already closed, or a tracker that is not the code host, gets no writes', async () => {
    const closed = delivery('main', {state: 'CLOSED'});
    await mergePr(closed.run, closed.options);
    expect(closed.writes).toEqual([]);
    const jira = delivery('main');
    await mergePr(jira.run, {...jira.options, ticketNaming: 'key-in-title'});
    expect(jira.writes).toEqual([]);
  });

  test('a close that fails is reported and the merge still stands', async () => {
    const {run, options} = delivery('main', {failing: true});
    const r = await mergePr(run, options);
    expect(r.merged).toBe(true);
    expect(r.ticket_warning).toContain('no permission');
  });
});
