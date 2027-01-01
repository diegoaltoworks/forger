import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, writeFileSync} from 'fs';
import {join} from 'path';

import {loadConfig} from '../config';
import type {CommandRunner} from '../ports';
import type {PageModel, Screenshotter} from '../ports';
import {gatherCycleTime, gatherMeasures, loadOpinionFailures, measure} from './measure';
import {fakeGh, project, removeProjects, verifyContext, type Fake} from './verify-fake.test';

afterEach(removeProjects);

const offline: CommandRunner = () => {
  throw new Error('offline');
};

const context = (fake: Fake = {}) => verifyContext({...fake, values: {pr: undefined, ...fake.values}, parts: {positionals: ['measure'], ...fake.parts}});

const write = (root: string, path: string, text: string): void => {
  mkdirSync(join(root, path, '..'), {recursive: true});
  writeFileSync(join(root, path), text);
};

describe('measure', () => {
  test('refuses a prices file that is not JSON', () => {
    const root = project();
    write(root, '.forger/prices.json', 'not json');
    expect(() => gatherMeasures(context({root}).ctx, null)).toThrow('.forger/prices.json is not valid JSON');
  });

  test('still answers when the code host cannot be read', async () => {
    const c = context({run: offline, values: {json: true}});
    await measure.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '')).toHaveProperty('not_on_this_machine');
    expect(c.codes).toEqual([]);
  });

  test('--report refuses nothing and prints the comparison of a loop with no runs', async () => {
    const c = context({values: {report: true}});
    await measure.run(c.ctx);
    expect(() => JSON.parse(c.out[0] ?? '')).not.toThrow();
  });

  test('--diff needs two files', async () => {
    const c = context({values: {diff: true}});
    await expect(async () => measure.run(c.ctx)).toThrow('measure --diff needs two report files');
  });

  test('the cycle time reads the commands each run logged', () => {
    const root = project({measures: {repeated_min_seconds: 0}});
    const out = loadConfig(root).paths.output;
    const at = new Date().toISOString();
    write(root, join(out, 'iteration-1.log'), `=== forger iteration 1 ===\nticket: issue-1\nstarted: ${at}\nelapsed: 60s\noutcome: exited with code 0\n`);
    const line = JSON.stringify({command: 'bun run check', exit: 0, seconds: 30});
    write(root, join(out, 'commands-1.jsonl'), `${line}\n${line}\n`);
    const cycle = gatherCycleTime(context({root}).ctx, {since: null} as never);
    expect(JSON.stringify(cycle)).toContain('bun run check');
  });

  test('a check record that is not JSON is left out, and unreadable tickets count as none merged', () => {
    const root = project();
    write(root, loadConfig(root).paths.checks, `not json\n${JSON.stringify({ticket: 'issue-1', opinion: 'x', failed: 1, waived: 0})}\n`);
    const loaded = loadOpinionFailures(context({root, run: cmd => (cmd.startsWith('gh pr') ? offline(cmd) : fakeGh()(cmd))}).ctx);
    expect(loaded?.merged).toBe(0);
  });

  test('--opinions says when nothing is recorded yet', async () => {
    const c = context({values: {opinions: true, json: true}});
    await measure.run(c.ctx);
    expect(c.out).toEqual([JSON.stringify({recorded: false})]);
  });
});

describe('measure <target> <selector>', () => {
  const ui = JSON.stringify({paths: ['a'], start: 's', url: 'http://localhost:9', routes: ['/'], themes: ['light']});
  const server = {async start() {}, async waitReady() {}, async stop() {}};
  const fit = (capture: Screenshotter['capture'], values: Record<string, unknown> = {}) => {
    const root = project();
    write(root, '.forger/ui.json', ui);
    return context({root, values, parts: {positionals: ['measure', '/', 'h1'], adapters: {shellAppServer: () => server, playwrightScreenshotter: () => ({capture})}}});
  };
  const page = (textWidth: number): Screenshotter['capture'] => async shots =>
    shots.map((s): PageModel => ({viewport: {width: s.width, height: s.height}, console: [], elements: {}, fits: [{textWidth, availableWidth: 100, wraps: textWidth > 100, clipped: false}]}));

  test('text that fits is reported with no failing code', async () => {
    const c = fit(page(10), {json: true});
    await measure.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '')).toMatchObject({fits: true});
    expect(c.codes).toEqual([]);
  });

  test('text that does not fit exits 1', async () => {
    const c = fit(page(500));
    await measure.run(c.ctx);
    expect(c.out).toHaveLength(1);
    expect(c.codes).toEqual([1]);
  });

  test('an error that is neither config nor environment is not swallowed', async () => {
    const c = fit(async () => {
      throw new Error('a defect');
    });
    await expect(async () => measure.run(c.ctx)).toThrow('a defect');
  });
});

describe('measure over merged pull requests', () => {
  test('a diff that cannot be read is no evidence, and tickets with a bug issue are read', () => {
    const run = fakeGh(undefined, cmd => {
      if (cmd.startsWith('gh pr list')) return JSON.stringify([{number: 5, title: 't', body: '', closingIssuesReferences: [{number: 9}]}]);
      if (cmd.startsWith('gh pr diff')) return offline(cmd);
      if (cmd.startsWith('gh issue list')) return JSON.stringify([{number: 11, title: 'a bug', labels: [{name: 'bug'}], body: 'broke'}, {number: 9, title: 'closed', labels: [], body: '## What'}]);
      return undefined;
    });
    const root = project();
    const config = loadConfig(root);
    write(root, config.paths.checks, `${JSON.stringify({ticket: 'issue-9', opinion: 'x', failed: 1, waived: 0})}\n`);
    write(root, config.paths.log, 'done (session: abcdef12) $1.00\n');
    const c = context({root, run});
    expect(gatherMeasures(c.ctx, null)).toBeDefined();
    expect(loadOpinionFailures(c.ctx)?.merged).toBe(1);
  });
});
