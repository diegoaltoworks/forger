import {afterEach, describe, expect, test} from 'bun:test';
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {type BacklogData, backlogFrom} from '../backlog';
import {localStateFor, memoryStateStore} from '../adapters';
import {mergeConfig} from '../config';
import {sealRecord, verdictsFolder} from './engine-home/seal';
import {eventLine, parseAllEvents, terminalEvent} from './events';
import {keepsWork} from './iteration';
import {AutomationRunner} from './runner';
import {defaultState} from './state';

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

/** Two owner-reviews tickets; the worker of the first run of a ticket opens its PR, a later one finds it and never leaves base. */
function ownerReviewLoop(opts: {labelsLost?: boolean} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-iteration-'));
  dirs.push(root);
  const config = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent'}});
  const body = '## Merge\n\nowner reviews\n';
  const labelled = new Set<string>();
  const load = (): BacklogData => ({
    features: Object.fromEntries(['issue-5', 'issue-6'].map((id, i) => [id, {priority: `P${i}`, status: labelled.has(id) ? 'owner_review' : 'not_started', body}])),
  });
  const opened: string[] = [];
  const worked: string[] = [];
  const pr = {state: 'OPEN', conclusion: 'SUCCESS', verify: 'SUCCESS'};
  let branch = 'main';
  const git = (cmd: string): string => {
    const label = /^gh issue edit (\d+) --add-label 'owner-review'/.exec(cmd);
    if (label && !opts.labelsLost) labelled.add(`issue-${label[1]}`);
    if (cmd.startsWith('gh issue view')) return '';
    if (cmd === "git rev-parse 'origin/main'") return 'aaa';
    if (cmd === 'git branch --show-current') return branch;
    if (cmd.startsWith('git ls-remote --heads origin')) return 'ccc';
    const view = /^gh pr view (\S+) --json number,state/.exec(cmd);
    const number = view ? Number(view[1]?.replace('feat/issue-', '')) % 70 : 0;
    if (!view || !opened.includes(`issue-${number}`)) return '';
    return JSON.stringify({
      number: 70 + number,
      state: pr.state,
      headRefOid: `h${number}`,
      statusCheckRollup: [
        {__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: pr.conclusion},
        ...(pr.verify === '' ? [] : [{__typename: 'StatusContext', context: 'forger/verify', state: pr.verify}]),
      ],
    });
  };
  const runner = new AutomationRunner(root, config, backlogFrom(load, config), {
    stateStore: localStateFor(root, config),
    gitRunner: git,
    agent: {
      run: async o => {
        const ticket = /issue-[56]/.exec(o.env?.FORGER_TICKET ?? '')?.[0] ?? '';
        worked.push(ticket);
        branch = opened.includes(ticket) ? 'main' : `feat/${ticket}`;
        if (!opened.includes(ticket)) opened.push(ticket);
        return {exitCode: 0, signal: null, output: '<process>complete</process>', timedOut: false};
      },
    },
  });
  const state = () => JSON.parse(readFileSync(join(root, config.paths.state), 'utf-8'));
  const events = () => parseAllEvents(readFileSync(join(root, config.paths.events), 'utf-8'));
  /** What `send-back` does to the event file and the ticket's label. */
  const sendBack = (ticket: string, number: number): void => {
    appendFileSync(join(root, config.paths.events), eventLine(terminalEvent('sent_back', 0, ticket, `PR #${number}: the wording is wrong`, new Date(), {head: 'h5'})));
    labelled.delete(ticket);
  };
  return {runner, state, events, worked, pr, sendBack};
}

describe('a ticket handed to the owner', () => {
  test('the iteration after an owner-review hand-off picks a different ticket', async () => {
    const loop = ownerReviewLoop();
    await loop.runner.runIteration(1);
    expect(loop.state().status).toBe('owner-review');
    await loop.runner.runIteration(2);
    expect(loop.worked).toEqual(['issue-5', 'issue-6']);
    expect(loop.state()).toMatchObject({consecutive_failures: 0, failed_iterations: 0, owner_review_tasks: ['issue-5', 'issue-6']});
  });

  test('a run on a ticket already handed to the owner is neutral and leaves the failure counter unchanged', async () => {
    const loop = ownerReviewLoop({labelsLost: true});
    await loop.runner.runIteration(1);
    await loop.runner.runIteration(2);
    expect(loop.worked).toEqual(['issue-5', 'issue-5']);
    expect(loop.state()).toMatchObject({status: 'owner-review', consecutive_failures: 0, failed_iterations: 0, set_aside_tasks: []});
    expect(loop.events().filter(e => e.event === 'owner_review')).toHaveLength(1);
  });

  test('runs that keep finding a handed-over ticket still count as a stall, so the loop ends', async () => {
    const loop = ownerReviewLoop({labelsLost: true});
    await loop.runner.runIteration(1);
    await loop.runner.runIteration(2);
    await loop.runner.runIteration(3);
    expect(loop.state()).toMatchObject({status: 'owner-review', stall_count: 2});
  });

  test('a handed-over pull request that closed, went red or lost its verdict does not hide a failure', async () => {
    for (const change of [{state: 'CLOSED'}, {conclusion: 'FAILURE'}, {verify: ''}]) {
      const loop = ownerReviewLoop({labelsLost: true});
      await loop.runner.runIteration(1);
      Object.assign(loop.pr, change);
      await loop.runner.runIteration(2);
      expect(loop.state()).toMatchObject({status: 'failed', consecutive_failures: 1});
    }
  });

  test('a ticket the owner sent back can be picked again', async () => {
    const loop = ownerReviewLoop();
    await loop.runner.runIteration(1);
    loop.sendBack('issue-5', 75);
    await loop.runner.refreshBacklog();
    await loop.runner.runIteration(2);
    expect(loop.worked).toEqual(['issue-5', 'issue-5']);
    expect(loop.state()).toMatchObject({status: 'failed', consecutive_failures: 1});
  });
});

/** One ticket whose worker reaches its deadline with its PR pushed and checks pending; the engine's own `verify` passes or not. */
function deadlineLoop(opts: {decision?: 'pass' | 'block'} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'forger-iteration-'));
  dirs.push(root);
  const config = mergeConfig({});
  const pr = {head: 'h1'};
  const calls = {workers: 0, steps: [] as string[]};
  const git = (cmd: string): string => {
    if (cmd === "git rev-parse 'origin/main'") return 'aaa';
    if (cmd === 'git branch --show-current') return calls.workers > 0 ? 'feat/the_ticket' : 'main';
    if (cmd.startsWith('git ls-remote --heads origin')) return 'ccc';
    if (!cmd.startsWith('gh pr view feat/the_ticket') || calls.workers === 0) return '';
    return JSON.stringify({number: 75, state: 'OPEN', headRefOid: pr.head, statusCheckRollup: [{__typename: 'CheckRun', name: 'gates', status: 'IN_PROGRESS'}]});
  };
  const decision = opts.decision ?? 'pass';
  const runner = new AutomationRunner(root, config, backlogFrom(() => data, config), {
    stateStore: localStateFor(root, config),
    gitRunner: git,
    agent: {
      run: async () => {
        calls.workers++;
        return {exitCode: 0, signal: null, output: '<process>stop deadline</process> waiting for verify', timedOut: false};
      },
    },
    openPr: {
      find: () => (calls.workers === 0 ? null : {number: 75, author: 'loop', checks: 'pending', failing_checks: [], behind: false, conflicting: false}),
      loopAccounts: () => ['loop'],
      update: () => ({updated: false, reason: 'not behind'}),
      newHeadChecks: async () => ({checks: 'success', failing_checks: []}),
      verify: async () => (calls.steps.push('verify'), {decision, open: []}),
      merge: async () => (calls.steps.push('merge'), {merged: true, reason: null}),
    },
  });
  const state = () => JSON.parse(readFileSync(join(root, config.paths.state), 'utf-8'));
  const setCounters = (stall: number, failures: number): void => {
    writeFileSync(join(root, config.paths.state), JSON.stringify({...state(), stall_count: stall, consecutive_failures: failures}));
  };
  const waits = () => parseAllEvents(readFileSync(join(root, config.paths.events), 'utf-8')).filter(e => e.event === 'waiting_for_verify');
  const eventText = () => readFileSync(join(root, config.paths.events), 'utf-8');
  return {runner, state, setCounters, waits, eventText, calls, pr};
}

describe('a run that waits for verify', () => {
  test('waiting for verify writes its event and leaves the stall and failure counters unchanged', async () => {
    const loop = deadlineLoop({decision: 'block'});
    await loop.runner.runIteration(1);
    expect(loop.state()).toMatchObject({status: 'waiting-verify', stall_count: 0, consecutive_failures: 0, failed_iterations: 0, set_aside_tasks: []});
    expect(loop.waits()).toMatchObject([{iteration: 1, ticket: 'the_ticket', reason: 'PR #75', head: 'h1'}]);
    expect(loop.eventText()).not.toContain('"set_aside"');

    loop.setCounters(1, 2);
    loop.pr.head = 'h2';
    await loop.runner.runIteration(2);
    expect(loop.state()).toMatchObject({status: 'waiting-verify', stall_count: 1, consecutive_failures: 2});
    expect(loop.waits().map(e => e.head)).toEqual(['h1', 'h2']);
  });

  test('a worker that leaves the head it was given counts as a stall, so the loop ends', async () => {
    const loop = deadlineLoop({decision: 'block'});
    await loop.runner.runIteration(1);
    await loop.runner.runIteration(2);
    expect(loop.state()).toMatchObject({status: 'waiting-verify', stall_count: 1, consecutive_failures: 0});
    expect(loop.waits()).toHaveLength(1);
  });

  test('the next pick of a waiting ticket verifies and merges with no worker started', async () => {
    const loop = deadlineLoop();
    await loop.runner.runIteration(1);
    expect(loop.calls).toEqual({workers: 1, steps: []});
    expect(await loop.runner.runIteration(2)).toBe(true);
    expect(loop.calls).toEqual({workers: 1, steps: ['verify', 'merge']});
  });
});

/**
 * One ticket the tracker reads completed as soon as its worker ends. The branch's PR reads open, and the tracker names
 * no merged PR, until the engine has paused `after` times; `by` says which of the two shows the merge.
 */
function lateMerge(after: number, by: 'pull request' | 'tracker') {
  const root = mkdtempSync(join(tmpdir(), 'forger-iteration-'));
  dirs.push(root);
  const config = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent'}});
  const seen = {worked: false, pauses: 0};
  const landed = (how: typeof by): boolean => by === how && seen.pauses >= after;
  const git = (cmd: string): string => {
    if (cmd === "git rev-parse 'origin/main'") return 'aaa';
    if (cmd === 'git branch --show-current') return seen.worked ? 'feat/issue-5' : 'main';
    if (cmd.startsWith('git ls-remote --heads origin')) return 'ccc';
    if (cmd.startsWith('gh api graphql') && cmd.includes('i5: issue(number: 5)')) {
      const closer = {__typename: 'Commit', associatedPullRequests: {nodes: [{number: 75, merged: landed('tracker'), baseRefName: 'main'}]}};
      return JSON.stringify({data: {repository: {i5: {state: 'CLOSED', timelineItems: {nodes: [{closer}]}}}}});
    }
    if (!/^gh pr view (feat\/issue-5|75) --json number,state/.test(cmd) || !seen.worked) return '';
    const checks = [
      {__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'SUCCESS'},
      {__typename: 'StatusContext', context: 'forger/verify', state: 'SUCCESS'},
    ];
    return JSON.stringify({number: 75, state: landed('pull request') ? 'MERGED' : 'OPEN', headRefOid: 'h1', statusCheckRollup: checks});
  };
  const load = (): BacklogData => ({features: {'issue-5': {priority: 'P0', status: seen.worked ? 'completed' : 'not_started'}}});
  const runner = new AutomationRunner(root, config, backlogFrom(load, config), {
    stateStore: localStateFor(root, config),
    gitRunner: git,
    sleep: async () => void seen.pauses++,
    agent: {
      run: async () => {
        seen.worked = true;
        return {exitCode: 0, signal: null, output: '<process>complete</process>', timedOut: false};
      },
    },
  });
  const state = () => JSON.parse(readFileSync(join(root, config.paths.state), 'utf-8'));
  return {root, runner, state, seen, halted: () => existsSync(join(root, config.paths.halt))};
}

describe('a ticket that reads completed before its merge shows', () => {
  test('a pull request that merges after the last fetch is recorded as merged with no halt', async () => {
    for (const by of ['pull request', 'tracker'] as const) {
      for (const after of [0, 1, 2]) {
        const loop = lateMerge(after, by);
        expect(await loop.runner.runIteration(1)).toBe(true);
        expect(loop.halted()).toBe(false);
        expect(loop.state()).toMatchObject({status: 'completed', completed_tasks: ['issue-5'], consecutive_failures: 0});
        expect(loop.seen.pauses).toBe(after);
      }
    }
  });

  test('a merge that never shows still halts', async () => {
    const loop = lateMerge(Number.POSITIVE_INFINITY, 'tracker');
    expect(await loop.runner.runIteration(1)).toBe(false);
    expect(loop.halted()).toBe(true);
    expect(loop.state().last_error).toContain('nothing merged');
  });

  test('a run a dead runner left open looks again too', async () => {
    const loop = lateMerge(0, 'tracker');
    loop.seen.worked = true;
    writeFileSync(join(loop.root, '.forger', 'state.json'), JSON.stringify({...defaultState(), status: 'running', iteration: 1, in_flight: [{ticket: 'issue-5', pid: null, session_id: 's', snapshot: null, started_at: 't'}]}));
    loop.runner.closeOrphan();
    expect(loop.halted()).toBe(false);
    expect(loop.state().completed_tasks).toEqual(['issue-5']);
  });
});

/**
 * One iteration where HEAD visits another ticket's branch, whose PR is open and
 * green, as a verify beside the worker does. `built` is whether the worker
 * merged the picked ticket's PR first.
 */
async function runBesideAnotherPr(built: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'forger-iteration-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  const config = mergeConfig({});
  const both: BacklogData = {features: {the_ticket: {priority: 'P0', status: 'not_started', depends_on: []}, other: {priority: 'P1', status: 'not_started', depends_on: []}}};
  const pr = (number: number, state: string, head: string) =>
    JSON.stringify({number, state, mergedAt: state === 'MERGED' ? 'then' : null, headRefOid: head, statusCheckRollup: [{__typename: 'CheckRun', name: 'gates', status: 'COMPLETED', conclusion: 'SUCCESS'}]});
  const visit = ['checkout: moving from feat/other to main', 'checkout: moving from main to feat/other'];
  const work = ['checkout: moving from feat/the_ticket to main', 'commit: feat: the ticket', 'checkout: moving from main to feat/the_ticket'];
  let spawned = false;
  const git = (cmd: string): string => {
    if (cmd === 'git branch --show-current') return 'main';
    if (cmd === 'git reflog --format=%gs') return spawned ? [...visit, ...(built ? work : []), 'old'].join('\n') : 'old';
    if (cmd.startsWith('gh pr view feat/other ')) return pr(80, 'OPEN', 'head80');
    if (cmd.startsWith('gh pr view feat/the_ticket ') && built) return pr(75, 'MERGED', 'head75');
    if (cmd === "git ls-remote --heads origin 'feat/other'") return 'ccc';
    return '';
  };
  const folder = verdictsFolder(root);
  dirs.push(folder);
  mkdirSync(folder, {recursive: true});
  writeFileSync(join(folder, 'pr-75-head75.json'), JSON.stringify(sealRecord({pr: 75, head: 'head75', ticket: 'the_ticket', verifier: 'm', decision: 'pass', entries: [], problems: [], at: '2000-01-01T00:00:00Z'})));
  const runner = new AutomationRunner(root, config, backlogFrom(() => both, config), {
    stateStore: localStateFor(root, config),
    gitRunner: git,
    sleep: async () => {},
    agent: {run: async () => ((spawned = true), {exitCode: 0, signal: null, output: '<process>complete</process>', timedOut: false})},
  });
  const merged = await runner.runIteration(1);
  const read = (file: string) => readFileSync(join(root, '.forger', file), 'utf-8');
  return {merged, state: JSON.parse(read('state.json')), log: read('work.log'), output: read('output/iteration-1.log')};
}

describe('a run beside another ticket\'s open pull request', () => {
  test('a worker\'s result is read from the branch and pull request of the ticket it was given', async () => {
    const r = await runBesideAnotherPr(true);
    expect(r.merged).toBe(true);
    expect(r.state.status).toBe('completed');
    expect(r.output).toContain('ticket: the_ticket\nengine pick: the_ticket\n');
    expect(r.log).not.toContain('Worker took');
  });

  test('another ticket\'s open green pull request is not read as the worker\'s output', async () => {
    const r = await runBesideAnotherPr(false);
    expect(r.merged).toBe(false);
    expect(r.state.status).toBe('failed');
    expect(r.state.last_error).toBe('Claimed complete but nothing merged into main');
    expect(r.log).not.toContain('Worker took');
  });

  test('a merged result beside another open pull request counts no stall', async () => {
    const r = await runBesideAnotherPr(true);
    expect(r.state.stall_count).toBe(0);
    expect(r.state.completed_iterations).toBe(1);
    expect(r.log).not.toContain('Nothing merged');
  });
});

describe('the design direction in a worker prompt', () => {
  async function promptFor(labels: string[], direction: string | undefined) {
    const root = mkdtempSync(join(tmpdir(), 'forger-iteration-'));
    dirs.push(root);
    mkdirSync(join(root, '.forger'));
    writeFileSync(join(root, '.forger', 'ui.json'), JSON.stringify({paths: ['src/**'], start: 's', direction}));
    writeFileSync(join(root, 'DESIGN.md'), '## Colors\n');
    const config = mergeConfig({tracker: {kind: 'github', label: 'ready-for-agent'}});
    const load = (): BacklogData => ({features: {'issue-5': {priority: 'P0', status: 'not_started', body: ''}}});
    let prompt = '';
    const runner = new AutomationRunner(root, config, backlogFrom(load, config), {
      stateStore: localStateFor(root, config),
      gitRunner: cmd => (cmd.startsWith('gh issue view') ? JSON.stringify({labels: labels.map(name => ({name})), body: ''}) : ''),
      agent: {
        run: async request => {
          prompt = request.prompt;
          return {exitCode: 0, signal: null, output: '<process>stop</process>', timedOut: false};
        },
      },
    });
    await runner.runIteration(1);
    return prompt;
  }

  test('a ui ticket is told to read the file', async () => {
    expect(await promptFor(['ui'], 'DESIGN.md')).toContain('Read `DESIGN.md` before you change a screen');
  });

  test('another ticket, or a project with no direction, is told nothing', async () => {
    expect(await promptFor(['bug'], 'DESIGN.md')).not.toContain('Design direction');
    expect(await promptFor(['ui'], undefined)).not.toContain('Design direction');
    expect(await promptFor(['ui'], '../outside.md')).not.toContain('Design direction');
  });
});
