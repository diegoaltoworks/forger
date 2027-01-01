import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {mergeConfig} from '../config';
import {githubTracker} from '../tracker';
import {capturing, type CommandRunner, type ShotRequest} from '../ports';
import {encodePng} from '../ui';
import {contract} from './contract';
import {evalCommand} from './eval';
import {fakeContext} from './fake-context.test';
import {migrate} from './migrate';
import {pipeline, storedPlanFor} from './pipeline';
import {runLogged} from './run-logged';
import {screenshot} from './screenshot';
import {engineFacts} from './version/command';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const pluginRoot = join(import.meta.dir, '..', '..', '..');

function project(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-run-cmd-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), {recursive: true});
    writeFileSync(join(root, name), content);
  }
  return root;
}

describe('contract failures', () => {
  async function run(root: string, values: Record<string, unknown>) {
    const fake = fakeContext({
      values,
      projectRoot: root,
      pluginRoot,
      config: mergeConfig({}),
      run: () => () => {
        throw new Error('git is down');
      },
    });
    await contract.run(fake.ctx);
    return fake;
  }

  test('an overlay that cannot be read is reported', async () => {
    const root = project({'.forger/pipeline.json': 'not json'});
    const fake = await run(root, {slot: 'review', file: 'r.json'});
    expect(fake.err.join('')).toContain('pipeline.json');
    expect(fake.codes).toEqual([1]);
  });

  test('facts that cannot be gathered are reported', async () => {
    const root = project({'r.json': '[]'});
    const fake = await run(root, {slot: 'review', file: join(root, 'r.json')});
    expect(fake.err).toEqual(['contract: git is down']);
    expect(fake.codes).toEqual([1]);
  });

  test('an unknown slot names the slots that have a contract', async () => {
    const fake = await run(project(), {slot: 'nope', file: 'r.json'});
    expect(fake.err.join('')).toContain('no contract for slot "nope"; slots with one: ');
    expect(fake.codes).toEqual([1]);
  });

  test('a failed result is listed as text with the next step', async () => {
    const root = project({'r.json': '{"status":"conflict"}'});
    const fake = await run(root, {slot: 'rebase_clean', file: join(root, 'r.json')});
    expect(fake.out[0]).toStartWith('rebase_clean: rebase_clean failed\n  the rebase is not clean');
    expect(fake.out[0]).toContain('\nnext: retry');
    expect(fake.codes).toEqual([1]);
  });

  test('an attempt that cannot be recorded is said and the result still prints', async () => {
    const root = project({'r.json': '{"status":"clean"}', 'blocker': 'a file'});
    const fake = fakeContext({values: {slot: 'rebase_clean', file: join(root, 'r.json'), ticket: 'issue-1'}, projectRoot: root, pluginRoot, config: {...mergeConfig({}), paths: {events: 'blocker/events.jsonl'}}});
    await contract.run(fake.ctx);
    expect(fake.err.join('')).toContain('the attempt was not recorded');
    expect(fake.out.join('')).toContain('rebase_clean ok');
    expect(fake.codes).toEqual([]);
  });
});

describe('eval', () => {
  function plugin(meta: string): string {
    return project({'evals/review/one/case.json': meta, 'evals/review/one/input.md': 'diff'});
  }

  async function run(root: string) {
    const fake = fakeContext({
      values: {slot: 'review', skill: 'my-skill'},
      projectRoot: project(),
      pluginRoot: root,
      config: mergeConfig({}),
      deps: {agent: {run: async () => ({exitCode: 0, signal: null, output: '', timedOut: false})}},
    });
    await evalCommand.run(fake.ctx);
    return fake;
  }

  test('a case that cannot be read is refused', async () => {
    const fake = await run(plugin('not json'));
    expect(fake.err.join('')).toStartWith('eval: a case is malformed');
    expect(fake.codes).toEqual([1]);
  });

  test('prints the score and each case as text', async () => {
    const fake = await run(plugin('{}'));
    expect(fake.out.join('')).toContain('review / my-skill: 0/1 cases passed');
    expect(fake.out.join('')).toContain('FAIL one');
    expect(fake.codes).toEqual([1]);
  });
});

describe('migrate --state', () => {
  test('a refusal by the engine lock exits 1 without writing', async () => {
    const root = project({'.forger/workloop.config.json': JSON.stringify({paths: {lock: '.forger/lock'}}), '.forger/lock': String(process.pid)});
    const fake = fakeContext({values: {state: true}, projectRoot: root, adapters: {gitStateStore: () => ({})}});
    await migrate.run(fake.ctx);
    expect(fake.codes).toEqual([1]);
    expect(fake.out).toEqual([]);
  });
});

describe('pipeline', () => {
  function context(values: Record<string, unknown> = {}, config = mergeConfig({})) {
    const run: CommandRunner = () => {
      throw new Error('gh is down');
    };
    return fakeContext({values, projectRoot: project(), pluginRoot, config, installedSkills: () => [], collectionRoots: () => [], tracker: () => githubTracker(run, capturing(run))});
  }

  test('prints each stage with its gate and slots as text', async () => {
    const fake = context();
    await pipeline.run(fake.ctx);
    expect(fake.out.join('')).toStartWith('flavour ');
    expect(fake.out.join('')).toContain('-> gate: ');
  });

  test('--stage keeps that stage only, and refuses a stage that is not there', async () => {
    const all = context({json: true});
    await pipeline.run(all.ctx);
    const first = JSON.parse(all.out[0]!).stages[0].id;
    const one = context({json: true, stage: first});
    await pipeline.run(one.ctx);
    expect(JSON.parse(one.out[0]!).stages.map((s: {id: string}) => s.id)).toEqual([first]);
    const none = context({stage: 'nope'});
    await pipeline.run(none.ctx);
    expect(none.err.join('')).toContain('no stage "nope"');
    expect(none.codes).toEqual([1]);
  });

  test('the loop stores a plan, or nothing when it cannot be resolved', () => {
    expect(storedPlanFor(context().ctx, null)).not.toBeNull();
    expect(storedPlanFor(context().ctx, 'issue-4')).toBeNull();
  });
});

describe('run-logged', () => {
  test('refuses without a log file', async () => {
    const fake = fakeContext({positionals: ['run-logged', 'true']});
    await runLogged.run(fake.ctx);
    expect(fake.err.join('')).toStartWith('Usage: run-logged');
    expect(fake.codes).toEqual([1]);
  });
});

describe('screenshot', () => {
  const UI = JSON.stringify({paths: ['a'], start: 's', url: 'http://localhost:9', themes: ['light'], viewports: [{name: 'phone', width: 10, height: 10}], routes: ['/'], states: [{name: 'world', assert: {visible: '.hud'}}]});
  const server = () => ({start: async () => {}, waitReady: async () => {}, stop: async () => {}});
  const hidden = {viewport: {width: 10, height: 10}, console: [], elements: {'.hud': {found: true, visible: false, box: null, pixels: []}}};

  async function shoot(values: Record<string, unknown>, capture: (requests: ShotRequest[]) => Promise<unknown>) {
    const root = project({'.forger/ui.json': UI, 'docs/design/w/index.html': '<html></html>'});
    const fake = fakeContext({
      values,
      positionals: ['screenshot'],
      projectRoot: root,
      config: mergeConfig({}),
      adapters: {execCapture: () => () => ({exitCode: 0, stdout: '', stderr: ''}), shellAppServer: server, staticAppServer: server, playwrightScreenshotter: () => ({capture}), playwrightAuditor: () => ({audit: async () => [], keyboard: async () => [], motion: async () => []})},
    });
    await screenshot.run(fake.ctx);
    return {...fake, root};
  }

  test('a wireframe is captured and its files are listed', async () => {
    const answered: Promise<string>[] = [];
    const serve = spyOn(Bun, 'serve').mockImplementationOnce(((options: {fetch: () => Response}) => {
      answered.push(options.fetch().text());
      return {port: 4100, stop: () => {}};
    }) as never);
    const fake = await shoot({wireframe: 'w'}, async () => []);
    serve.mockRestore();
    expect(await Promise.all(answered)).toEqual(['']);
    expect(fake.out.join('')).toContain('docs/design/w/');
    expect(fake.codes).toEqual([]);
  });

  test('a failed assertion prints the failure and exits 1', async () => {
    const fake = await shoot({}, async requests => requests.map(() => hidden));
    expect(fake.err.join('')).toContain('.hud');
    expect(fake.codes).toEqual([1]);
  });

  test('--before writes one comparison image for each screen that changed', async () => {
    let shade = 0;
    const fake = await shoot({before: true, json: true}, async requests => {
      shade += 100;
      const png = encodePng({width: 1, height: 1, data: new Uint8Array([shade, 0, 0, 255])});
      for (const r of requests) {
        mkdirSync(join(r.file!, '..'), {recursive: true});
        writeFileSync(r.file!, png);
      }
      return [];
    });
    const report = JSON.parse(fake.out[0]!);
    expect(report.compare.length).toBeGreaterThan(0);
    for (const file of report.compare) expect(existsSync(join(fake.root, file))).toBe(true);
  });

  test('an unexpected failure is thrown to the entry point', async () => {
    await expect(shoot({}, () => Promise.reject(new Error('browser gone')))).rejects.toThrow('browser gone');
  });
});

describe('the engine versions', () => {
  test('a lock that cannot be read names no pack version', () => {
    const root = project({'.forger/forger.lock.json': 'not json'});
    expect(engineFacts({projectRoot: root, pluginRoot, deps: {env: {HOME: root}}}, null).packs_version).toBeNull();
  });
});
