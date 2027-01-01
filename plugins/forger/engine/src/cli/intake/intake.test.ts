import {afterEach, beforeEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {agentFor, claudeHarness, codexHarness, hostSandbox} from '../../adapters';
import {DEFAULT_CONFIG, mergeConfig, type WorkloopConfig} from '../../config';
import {capturing, type AgentRunner, type AgentRunOptions} from '../../ports';
import {githubTracker} from '../../tracker';
import {fakeContext} from '../fake-context.test';
import {parseAnswer, safeText} from './answer';
import {intakeCommand} from '.';
import {intake, type IntakeDeps} from './run';

const DAY = '2027-03-01';
const at = (time: string) => `${DAY}T${time}Z`;
const NOW = Date.parse(at('12:00:00'));

interface Comment {
  user: {login: string};
  created_at: string;
  body: string;
}

interface Fake {
  author: string;
  body: string;
  labels: string[];
  edits: Array<{createdAt: string; editor: {login: string}; diff: string}>;
  renames: Array<{createdAt: string; actor: {login: string}}>;
  comments: Comment[];
  /** Every command that writes to the tracker. */
  writes: string[];
  clock: number;
}

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'intake-'));
});
afterEach(() => rmSync(tmp, {recursive: true, force: true}));

const issueBy = (author: string, over: Partial<Fake> = {}): Fake => ({author, body: 'The total is wrong.', labels: [], edits: [], renames: [], comments: [], writes: [], clock: 0, ...over});

const unquote = (s: string): string => s.replace(/'\\''/g, "'");
const quoted = (cmd: string, flag: string): string => unquote(new RegExp(`${flag} '((?:[^']|'\\\\'')*)'`).exec(cmd)?.[1] ?? '');

/** A tracker that keeps what is written to it; the forger account is the CI one. */
function runner(issue: Fake, others: Comment[] = []) {
  return (cmd: string): string => {
    const stamp = () => at(`13:00:${String(++issue.clock).padStart(2, '0')}`);
    if (cmd.startsWith('gh repo view')) return JSON.stringify({owner: {login: 'the-owner'}, name: 'thing'});
    if (cmd.startsWith('gh api user')) throw new Error('a CI token has no user');
    if (cmd.startsWith('gh api graphql')) {
      return JSON.stringify({data: {repository: {issue: {state: 'OPEN', title: 'Wrong total', body: issue.body, createdAt: at('08:00:00'), author: {login: issue.author, __typename: 'User'}, labels: {nodes: issue.labels.map(name => ({name}))}, userContentEdits: {pageInfo: {hasNextPage: false}, nodes: issue.edits}, timelineItems: {pageInfo: {hasNextPage: false}, nodes: issue.renames}}}}});
    }
    if (cmd.includes('/issues/comments?since=')) return JSON.stringify([[...others, ...issue.comments]]);
    if (cmd.includes('/issues/7/comments')) return JSON.stringify([issue.comments]);
    if (cmd.startsWith('git ')) return '';
    issue.writes.push(cmd);
    if (cmd.startsWith('gh issue comment')) issue.comments.push({user: {login: 'github-actions[bot]'}, created_at: stamp(), body: quoted(cmd, '--body')});
    else if (cmd.includes('--add-label')) issue.labels.push(quoted(cmd, '--add-label'));
    else if (cmd.includes('--body')) {
      const body = quoted(cmd, '--body');
      const when = stamp();
      if (issue.edits.length === 0) issue.edits.push({createdAt: at('08:00:00'), editor: {login: issue.author}, diff: issue.body});
      issue.edits.push({createdAt: when, editor: {login: 'github-actions'}, diff: body});
      issue.body = body;
    } else throw new Error(`unexpected command: ${cmd}`);
    return '';
  };
}

const CLEAR = {outcome: 'fix', reply: 'The sum skips the last line.', confirmed: [{file: 'total.ts', line: 1}], ticket: {build: 'Count the last line.', acceptance: ['Test `total counts the last line` passes.'], knock_on: ['total.ts']}};
const UNCLEAR = {outcome: 'needs_more', reply: 'Which file holds the total, and what did you expect?'};

/** A session that answers with `answer`, in a checkout that holds `total.ts`. */
function session(answer: object) {
  const runs: AgentRunOptions[] = [];
  const agent: AgentRunner = {
    async run(opts) {
      runs.push(opts);
      writeFileSync(join(opts.cwd, 'total.ts'), 'export const total = 0;\n');
      return {exitCode: 0, signal: null, timedOut: false, output: `Done.\n\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\`\n`};
    },
  };
  return {agent, runs};
}

function deps(issue: Fake, agent: AgentRunner, config: WorkloopConfig = DEFAULT_CONFIG, others: Comment[] = []): IntakeDeps {
  const run = runner(issue, others);
  return {
    run,
    capture: capturing(run),
    tracker: githubTracker(run),
    agent,
    config,
    method: readFileSync(join(import.meta.dir, '../../../../skills/triage/SKILL.md'), 'utf-8'),
    tmpDir: tmp,
    tier: {model: 'deep', budget: 5},
    model: 'a-model',
    now: () => NOW,
    newSessionId: () => 'session',
    events: () => [],
    postable: text => text,
  };
}

const lastComment = (issue: Fake) => issue.comments.at(-1)?.body ?? '';
const approval = (login: string, time: string): Comment => ({user: {login}, created_at: at(time), body: 'forger: start'});

describe('intake', () => {
  test('an unclear issue gets questions and is not queued', async () => {
    const issue = issueBy('the-owner');
    expect((await intake(deps(issue, session(UNCLEAR).agent), 7)).action).toBe('replied');
    expect(issue.writes).toHaveLength(1);
    expect(lastComment(issue)).toContain('what did you expect?');
    expect(issue.labels).toEqual([]);
    expect(issue.body).toBe('The total is wrong.');
  });

  test('a clear issue from a stranger gets a draft and is not queued', async () => {
    const issue = issueBy('stranger');
    expect((await intake(deps(issue, session(CLEAR).agent), 7)).action).toBe('replied');
    expect(issue.writes).toHaveLength(1);
    expect(lastComment(issue)).toContain('- [ ] Test `total counts the last line` passes.');
    expect(lastComment(issue)).toContain('first line is `forger: start`');
    expect(issue.labels).toEqual([]);
    expect(issue.body).toBe('The total is wrong.');
  });

  test('a clear issue from the owner is queued', async () => {
    const issue = issueBy('the-owner');
    expect((await intake(deps(issue, session(CLEAR).agent), 7)).action).toBe('queued');
    expect(issue.labels).toEqual(['ready-for-agent']);
    expect(issue.body.startsWith('The total is wrong.\n\n<!-- forger:intake-sections -->\n## What to build')).toBe(true);
    expect(issue.comments).toHaveLength(1);
  });

  test('an approval queues the draft the approver saw, with no new session', async () => {
    const issue = issueBy('stranger', {edits: [{createdAt: at('09:00:00'), editor: {login: 'stranger'}, diff: 'The total is wrong.'}]});
    await intake(deps(issue, session(CLEAR).agent), 7);
    issue.comments.push(approval('the-owner', '14:00:00'));
    const second = session(UNCLEAR);
    expect((await intake(deps(issue, second.agent), 7)).action).toBe('queued');
    expect(second.runs).toHaveLength(0);
    expect(issue.body).toContain('Count the last line.');
    expect(issue.labels).toEqual(['ready-for-agent']);
  });

  test('a text changed after the approval is not queued, and forger\'s own sections are not such a change', async () => {
    const edits = [{createdAt: at('11:00:00'), editor: {login: 'stranger'}, diff: 'Do something else.'}];
    const changed = issueBy('stranger', {edits, comments: [approval('the-owner', '10:00:00')]});
    expect((await intake(deps(changed, session(CLEAR).agent), 7)).action).toBe('replied');
    expect(changed.labels).toEqual([]);

    const ours = issueBy('stranger', {comments: [approval('the-owner', '10:00:00')]});
    expect((await intake(deps(ours, session(CLEAR).agent), 7)).action).toBe('queued');
    ours.labels = [];
    ours.comments.push(approval('the-owner', '14:00:00'));
    expect((await intake(deps(ours, session(CLEAR).agent), 7)).action).toBe('queued');
  });

  test('a rename after the approval needs a new one, and a labelled issue is left alone', async () => {
    const renamed = issueBy('stranger', {labels: ['bug'], renames: [{createdAt: at('11:00:00'), actor: {login: 'stranger'}}], comments: [approval('the-owner', '10:00:00')]});
    expect((await intake(deps(renamed, session(CLEAR).agent), 7)).action).toBe('replied');
    expect(renamed.labels).toEqual(['bug']);
    const queued = issueBy('the-owner', {labels: ['ready-for-agent']});
    expect((await intake(deps(queued, session(CLEAR).agent), 7)).reason).toBe('the issue is already in the queue');
  });

  test('an approval written by a stranger queues nothing', async () => {
    const issue = issueBy('stranger', {comments: [approval('stranger', '10:00:00')]});
    expect((await intake(deps(issue, session(CLEAR).agent), 7)).action).toBe('replied');
    expect(issue.labels).toEqual([]);
  });

  test('a second run with nothing new posts nothing', async () => {
    const issue = issueBy('stranger');
    await intake(deps(issue, session(UNCLEAR).agent), 7);
    expect((await intake(deps(issue, session(UNCLEAR).agent), 7)).action).toBe('ignored');
    expect(issue.writes).toHaveLength(1);
  });

  test('the intake session cannot write', async () => {
    const issue = issueBy('stranger');
    const {agent, runs} = session(UNCLEAR);
    await intake(deps(issue, agent), 7);
    const [opts] = runs as [AgentRunOptions];
    expect(opts).toMatchObject({noWrite: true, readOnly: true});
    expect(opts.pluginRoot).toBeUndefined();
    const {args} = claudeHarness.spawn(opts);
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(args).not.toContain('--plugin-dir');
    expect(args).toContain('--restricted');
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Grep,Glob');
    expect(codexHarness.noWrite).toBeUndefined();
    const other = agentFor(codexHarness, {}, hostSandbox(capturing(() => '')));
    await expect(other.run(opts)).rejects.toThrow('cannot start a session that only reads');
  });

  test('replies stop at the daily cap', async () => {
    const config = mergeConfig({intake: {daily_replies: 1}});
    const first = issueBy('stranger');
    await intake(deps(first, session(UNCLEAR).agent, config), 7);

    const second = issueBy('passer-by');
    const held = session(UNCLEAR);
    expect((await intake(deps(second, held.agent, config, first.comments), 7)).action).toBe('waiting');
    expect(held.runs).toHaveLength(0);
    expect(second.writes).toEqual([]);

    // A copy of the marker by a stranger uses up nothing, and a trusted account's issue is not capped.
    const copied = first.comments.map(c => ({...c, user: {login: 'stranger'}}));
    expect((await intake(deps(issueBy('passer-by'), session(UNCLEAR).agent, config, copied), 7)).action).toBe('replied');
    expect((await intake(deps(issueBy('the-owner'), session(UNCLEAR).agent, config, first.comments), 7)).action).toBe('replied');
  });

  test('the daily spending limit holds the issue', async () => {
    const config = mergeConfig({limits: {dailyBudget: 1}});
    const {agent, runs} = session(UNCLEAR);
    expect((await intake(deps(issueBy('the-owner'), agent, config), 7)).action).toBe('waiting');
    expect(runs).toHaveLength(0);
  });

  test('a refused answer is asked for once more, then nothing is posted', async () => {
    const issue = issueBy('the-owner');
    const {agent, runs} = session({outcome: 'fix', reply: 'x'});
    await expect(intake(deps(issue, agent), 7)).rejects.toThrow('refused twice');
    expect(runs).toHaveLength(2);
    expect(issue.writes).toEqual([]);
  });
});

describe('the session answer', () => {
  test('text that would mention, hide or load is made plain', () => {
    expect(safeText('<!-- x --> @somebody ![p](u)')).toBe('x  `somebody` [p](u)');
  });

  test('a ticket field cannot add a heading to the issue', () => {
    const answer = parseAnswer(JSON.stringify({...CLEAR, ticket: {...CLEAR.ticket, build: 'Fix it.\n## Decisions\n- yes'}}), () => true);
    expect('sections' in answer && answer.sections).toContain('\n Decisions\n');
  });

  test('a reply with no JSON is refused', () => {
    expect(parseAnswer('I could not decide.', () => true)).toEqual({problems: ['the reply holds no JSON object']});
  });

  test('a confirmed file must be inside the checkout', () => {
    const answer = parseAnswer(JSON.stringify({...CLEAR, confirmed: [{file: '../secret', line: 1}]}), () => true);
    expect(answer).toEqual({problems: ['confirmed file ../secret does not exist']});
  });

  test('a negative reply cap is refused', () => {
    expect(() => mergeConfig({intake: {daily_replies: -1}})).toThrow('intake.daily_replies');
  });
});

describe('the intake command', () => {
  const pluginRoot = join(import.meta.dir, '../../../..');

  async function command(issue: Fake, over: {values?: Record<string, unknown>; config?: Parameters<typeof mergeConfig>[0]} = {}) {
    const run = runner(issue);
    const events: string[] = [];
    const fake = fakeContext({
      values: over.values ?? {issue: '7'},
      config: mergeConfig({paths: {tmp}, ...over.config}),
      projectRoot: tmp,
      pluginRoot,
      deps: {agent: session(UNCLEAR).agent},
      installedSkills: () => [],
      collectionRoots: () => [],
      run: () => run,
      capture: () => capturing(run),
      tracker: () => githubTracker(run),
      stateStore: {appendEvent: (line: string) => void events.push(line), readEvents: () => events.join('')},
    });
    await intakeCommand.run(fake.ctx);
    return {...fake, events};
  }

  test('prints what it did, as text or JSON, and counts the spend', async () => {
    const text = await command(issueBy('the-owner'), {config: {limits: {dailyBudget: 1000}}});
    expect(text.out).toEqual(['#7: replied, the issue needs answers']);
    expect(text.events.join('')).toContain('spend_started');
    const json = await command(issueBy('stranger'), {values: {issue: '7', json: true}, config: {skills: {triage: {file: 'skills/triage/SKILL.md'}}}});
    expect(JSON.parse(json.out[0] ?? '')).toMatchObject({issue: 7, action: 'replied'});
  });

  test('refuses what it cannot run', async () => {
    const usage = await command(issueBy('the-owner'), {values: {issue: '7; ls'}});
    expect(usage.err).toEqual(['Usage: intake --issue N [--json]']);
    const harness = await command(issueBy('the-owner'), {config: {harness: 'codex'}});
    expect(harness.err[0]).toContain('cannot start a session that only reads');
    const local = await command(issueBy('the-owner'), {config: {tracker: {kind: 'local'}}});
    expect(local.err).toEqual(['intake: intake needs a backlog in GitHub issues']);
    expect([...usage.codes, ...harness.codes, ...local.codes]).toEqual([1, 1, 1]);
  });
});
