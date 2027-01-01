import {afterEach, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {memoryStateStore} from '../../adapters';
import {mergeConfig} from '../../config';
import {parseAllEvents, spentOn} from '../../loop';
import type {AgentRunner, AgentRunOptions} from '../../ports';
import type {CommandContext} from '../command';
import {countedAgent, readPrices, readTranscript} from '.';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

test("a session's transcript holds the files of its subagents", () => {
  const config = mkdtempSync(join(tmpdir(), 'forger-transcript-'));
  dirs.push(config);
  const project = join(config, 'projects', 'p');
  mkdirSync(join(project, 'session-1', 'subagents'), {recursive: true});
  writeFileSync(join(project, 'session-1.jsonl'), 'main');
  writeFileSync(join(project, 'session-1', 'subagents', 'agent-a.jsonl'), 'sub');
  writeFileSync(join(project, 'session-1', 'subagents', 'agent-a.meta.json'), 'meta');
  expect(readTranscript('session-1', config)).toBe('main\nsub');
  expect(readTranscript('session-2', config)).toBeNull();
});

const agent: AgentRunner = {run: async () => ({exitCode: 0, signal: null, output: '', timedOut: false})};
const NOON = Date.parse('2030-05-01T12:00:00Z');

function context(root: string, dailyBudget?: number) {
  const store = memoryStateStore();
  const warnings: string[] = [];
  const ctx = {
    config: mergeConfig(dailyBudget === undefined ? {} : {limits: {dailyBudget}}),
    stateStore: store,
    projectRoot: root,
    deps: {now: () => NOON},
    err: (m: string) => warnings.push(m),
  } as unknown as CommandContext;
  return {ctx, store, warnings};
}

test('no run is counted without a daily budget', () => {
  expect(countedAgent(context('/nowhere').ctx, agent)).toBe(agent);
});

test('a run costs what its transcript shows, and its budget when the transcript shows no usage', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forger-spend-cli-'));
  dirs.push(root);
  const project = join(root, 'projects', 'p');
  mkdirSync(project, {recursive: true});
  writeFileSync(join(project, 'used.jsonl'), JSON.stringify({message: {id: 'm', model: 'sonnet', usage: {input_tokens: 1_000_000}}}));
  writeFileSync(join(project, 'empty.jsonl'), '');
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = root;
  try {
    const {ctx, store} = context(root, 100);
    const counted = countedAgent(ctx, agent);
    const spent = () => spentOn(parseAllEvents(store.readEvents()), '2030-05-01');
    await counted.run({sessionId: 'used', tier: {model: 'standard', budget: 10}} as AgentRunOptions);
    expect(spent()).toBe(3);
    await counted.run({sessionId: 'empty', tier: {model: 'standard', budget: 10}} as AgentRunOptions);
    expect(spent()).toBe(13);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
});

test('a cost that cannot be recorded is warned of and the run still answers', async () => {
  const {ctx, store, warnings} = context('/nowhere', 100);
  let writes = 0;
  const append = store.appendEvent;
  store.appendEvent = (line, at) => {
    if (++writes > 1) throw new Error('branch gone');
    append(line, at);
  };
  expect((await countedAgent(ctx, agent).run({sessionId: 's', tier: {model: 'standard', budget: 10}} as AgentRunOptions)).exitCode).toBe(0);
  expect(warnings).toEqual(['The cost of the run was not recorded, so it counts at its budget: branch gone']);
});

test('a price file that is not a price table is refused', () => {
  const root = mkdtempSync(join(tmpdir(), 'forger-prices-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  for (const [text, message] of [['{', 'not valid JSON'], ['{"m": 1}', 'must map a model name']] as const) {
    writeFileSync(join(root, '.forger', 'prices.json'), text);
    expect(() => readPrices(root)).toThrow(message);
  }
});
