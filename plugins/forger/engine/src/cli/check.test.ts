import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {PLACEHOLDER_CHECK} from '../checks';
import {capturing, UiInfrastructureError, type CommandRunner, type PageModel} from '../ports';
import {githubTracker} from '../tracker';
import {check} from './check';
import {fakeContext} from './fake-context.test';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(files: Record<string, unknown> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-check-unit-'));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), typeof content === 'string' ? content : JSON.stringify(content));
  return root;
}

const UI = {paths: ['a'], start: 's', url: 'http://localhost:9', themes: ['light'], viewports: [{name: 'phone', width: 400, height: 300}], routes: ['/'], states: [{name: 'world', assert: {visible: '.hud'}}]};
const server = {start: async () => {}, waitReady: async () => {}, stop: async () => {}};

interface Setup {
  root?: string;
  values?: Record<string, unknown>;
  run?: CommandRunner;
  parts?: Record<string, unknown>;
}

async function checked(args: string[], setup: Setup = {}) {
  const run = setup.run ?? (() => '');
  const root = setup.root ?? project();
  const fake = fakeContext({
    values: setup.values ?? {},
    positionals: ['check', ...args],
    projectRoot: root,
    pluginRoot: root,
    deps: {env: {}},
    run: () => run,
    capture: () => capturing(run),
    tracker: () => githubTracker(run, capturing(run)),
    config: {base_branch: 'main'},
    commandHelp: () => ({}),
    adapters: {slcrProvider: () => ({report: () => null, slice: () => null})},
    ...setup.parts,
  });
  await check.run(fake.ctx);
  return {out: fake.out.join('\n'), err: fake.err.join('\n'), code: fake.codes.at(-1) ?? 0};
}

const failing = (message: string): CommandRunner => () => {
  throw new Error(message);
};

describe('check ui --states and check a11y', () => {
  const ui = () => project({'.forger/ui.json': UI});
  const page: PageModel = {viewport: {width: 400, height: 300}, console: [], elements: {'.hud': {found: true, visible: false, box: null, pixels: []}}};
  const adapters = (capture: () => Promise<PageModel[]>) => ({
    shellAppServer: () => server,
    playwrightScreenshotter: () => ({capture}),
    playwrightAuditor: () => ({audit: async () => (await capture(), []), keyboard: async () => [], motion: async () => []}),
  });

  test('a failed state assertion is printed and exits 1', async () => {
    const r = await checked(['ui'], {root: ui(), values: {states: true, json: true}, parts: {adapters: adapters(async () => [page])}});
    expect(JSON.parse(r.out)).toMatchObject([{file: 'world', rule: 'visible ".hud"'}]);
    expect(r.code).toBe(1);
  });

  test('check a11y prints an undecided result on stderr, and a waiver silences it', async () => {
    const results = {violations: [], incomplete: [{id: 'color-contrast', impact: 'serious', help: 'Contrast', nodes: [{target: ['p']}]}]};
    const parts = {adapters: {shellAppServer: () => server, playwrightAuditor: () => ({audit: async () => [{request: {url: 'http://localhost:9/', width: 400, height: 300, theme: 'light'}, results}], keyboard: async () => [], motion: async () => []})}};
    const open = await checked(['a11y'], {root: ui(), values: {json: true}, parts});
    expect(open.err).toContain('warning /:1: ui.a11y-undecided: color-contrast');
    expect(JSON.parse(open.out)).toEqual([]);
    expect(open.code).toBe(0);

    const root = ui();
    writeFileSync(join(root, '.forger', 'waivers.json'), JSON.stringify({waivers: [{opinion: 'ui.a11y-undecided', path: '/', reason: 'read by eye', approved_by: 'owner'}]}));
    expect((await checked(['a11y'], {root, values: {json: true}, parts})).err).toBe('');
  });

  test('an accessibility audit with nothing to report exits 0', async () => {
    const r = await checked(['a11y'], {root: ui(), values: {json: true}, parts: {adapters: adapters(async () => [])}});
    expect(JSON.parse(r.out)).toEqual([]);
    expect(r.code).toBe(0);
  });

  test.each([['ui', {states: true}], ['a11y', {}]] as const)('check %s exits 2 for a missing browser and 1 for any other error', async (name, values) => {
    const missing = adapters(async () => {
      throw new UiInfrastructureError('playwright-missing', 'no browser');
    });
    const gone = await checked([name], {root: ui(), values, parts: {adapters: missing}});
    expect([gone.err, gone.code]).toEqual(['no browser', 2]);
    const broken = await checked([name], {values: {...values, json: true}, parts: {adapters: missing}});
    expect(JSON.parse(broken.err)).toMatchObject({ok: false, infrastructure: false});
    expect(broken.code).toBe(1);
  });
});

describe('check tracker', () => {
  test('a GitHub tracker passes', async () => {
    const root = project({'.forger/workloop.config.json': {tracker: {kind: 'github'}}});
    const r = await checked(['tracker'], {root, values: {json: true}});
    expect(JSON.parse(r.out).ok).toBe(true);
    expect(r.code).toBe(0);
  });

  test('a Jira tracker with no credential variables exits 1', async () => {
    const root = project({'.forger/workloop.config.json': {tracker: {kind: 'jira', jira: {site: 'https://example.invalid', project: 'ABC'}}}});
    const r = await checked(['tracker'], {root});
    expect(r.out).not.toBe('');
    expect(r.code).toBe(1);
  });
});

describe('check with no name', () => {
  test('an error while the checks run is printed and exits 1', async () => {
    const r = await checked([], {parts: {tracker: () => failing('no tracker')(''), adapters: {slcrProvider: () => ({}), shellAppServer: () => server, playwrightAuditor: () => ({})}}});
    expect([r.err, r.code]).toEqual(['no tracker', 1]);
  });
});

describe('check drafts', () => {
  test('refuses no file and a file that is not there', async () => {
    const none = await checked(['drafts']);
    expect(none.err).toContain('give the file');
    const gone = await checked(['drafts', 'gone.md']);
    expect([gone.err, gone.code]).toEqual(['check drafts: no such file: gone.md', 1]);
  });

  test('passes an empty draft list and fails a document with no section', async () => {
    const root = project({'good.md': '## Drafted tickets\n\nnone\n', 'bad.md': 'nothing\n'});
    const good = await checked(['drafts', 'good.md'], {root});
    expect([good.out, good.code]).toEqual(['good.md: 0 draft(s), each can be filed', 0]);
    const bad = await checked(['drafts', 'bad.md'], {root, values: {json: true}});
    expect(JSON.parse(bad.out)).toMatchObject({ok: false, drafts: []});
    expect(bad.code).toBe(1);
    expect((await checked(['drafts', 'bad.md'], {root})).out).toContain('1 problem(s)');
  });

  test('exits 1 when the carried tickets cannot be read', async () => {
    const root = project({'d.md': '## Open from the last review\n\n- #4 open\n\n## Drafted tickets\n\nnone\n'});
    const r = await checked(['drafts', 'd.md'], {root, run: failing('offline')});
    expect(r.err).toContain('could not read the tickets named as open from the last review: ');
    expect(r.code).toBe(1);
  });
});

describe('check ticket', () => {
  const BODY = '## Acceptance\n- [ ] `bun run check` exits 0\n';

  const warned = async (parallelism: number, body = BODY): Promise<string> => {
    const tracker = {text: () => body, openTickets: () => [], labels: () => []};
    const root = project({'.forger/workloop.config.json': {parallelism}});
    const r = await checked(['ticket', '5'], {root, values: {json: true}, parts: {tracker: () => tracker}});
    return (JSON.parse(r.out).warnings as string[]).join('\n');
  };

  test('a ticket with no knock-on path gets a warning when workers can run together', async () => {
    expect(await warned(2)).toContain('no path or module under Knock-on');
    expect(await warned(2, `${BODY}## Knock-on\n- none\n`)).toContain('no path or module under Knock-on');
    expect(await warned(2, `${BODY}## Knock-on\n- \`src/a.ts\`\n`)).not.toContain('Knock-on');
  });

  test('a ticket with no knock-on path gets no warning when one worker runs', async () => {
    expect(await warned(1)).not.toContain('Knock-on');
  });

  test('refuses a number that is not one and an issue that cannot be read', async () => {
    expect((await checked(['ticket', 'x'])).err).toContain('give the issue number');
    const r = await checked(['ticket', '5'], {run: failing('offline')});
    expect(r.err).toContain('could not read issue #5: ');
    expect(r.code).toBe(1);
  });

  test('each comparison that cannot be made is a warning', async () => {
    const down = (): never => {
      throw new Error('down');
    };
    const tracker = {text: () => `${BODY}- [ ] The file \`src/a.ts\` exists\n`, openTickets: down, labels: down};
    const root = project({'.forger/structure.json': 'not json'});
    mkdirSync(join(root, 'src'));
    const r = await checked(['ticket', '5'], {root, values: {json: true}, run: failing('no git'), parts: {tracker: () => tracker}});
    const warnings = (JSON.parse(r.out).warnings as string[]).join('\n');
    for (const said of ['other open tickets', 'Placement against the structure', 'labels for the effort', 'paths the criteria name']) expect(warnings).toContain(said);
  });
});

describe('check sandbox', () => {
  const docker = (extra: Record<string, unknown> = {}) => project({'.forger/workloop.config.json': {sandbox: 'docker', tracker: {kind: 'github'}, ...extra}});

  test('the host sandbox has nothing to check', async () => {
    const r = await checked(['sandbox']);
    expect([r.out, r.code]).toEqual(['sandbox host: nothing to check', 0]);
  });

  test('an image that cannot be resolved exits 1', async () => {
    const r = await checked(['sandbox'], {root: docker(), values: {json: true}, run: failing('no docker')});
    expect(JSON.parse(r.err)).toMatchObject({sandbox: 'docker', ok: false});
    expect(r.code).toBe(1);
  });

  test('a contract item that fails exits 1', async () => {
    const run: CommandRunner = cmd => {
      if (cmd.startsWith('docker run')) throw new Error('missing');
      return '';
    };
    const r = await checked(['sandbox'], {root: docker({sandbox_image: 'img:1'}), values: {json: true}, run});
    expect(JSON.parse(r.out)).toMatchObject({image: 'img:1', ok: false});
    expect(r.code).toBe(1);
  });
});

describe('check spec', () => {
  test('a provider that is absent is a gap', async () => {
    const r = await checked(['spec'], {values: {json: true}});
    expect(JSON.parse(r.out).gaps.length).toBeGreaterThan(0);
  });

  test('the text form prints one line per gap and passes when none is a MUST', async () => {
    const r = await checked(['spec']);
    expect(r.out).toContain('\ngap (SHOULD): spec.ticket-names-requirements: ');
  });
});

describe('check structure', () => {
  test('--baseline records the entries and --update drops the ones gone', async () => {
    const root = project({'.forger/structure.json': {}});
    const written = await checked(['structure'], {root, values: {baseline: true}});
    expect(written.out).toBe('structure baseline: 0 entries recorded');
    const updated = await checked(['structure'], {root, values: {update: true, json: true}});
    expect(JSON.parse(updated.out)).toEqual({baseline: 'updated', removed: 0});
  });

  test('a clean tree has no finding, and an error is printed', async () => {
    const configured = () => project({'.forger/structure.json': {}});
    const clean = await checked(['structure'], {root: configured(), values: {json: true}});
    expect(JSON.parse(clean.out)).toEqual({findings: [], warnings: []});
    expect((await checked(['structure'], {root: configured()})).code).toBe(0);
    const broken = await checked(['structure'], {root: configured(), run: failing('no git')});
    expect(broken.err).toContain('no git');
    expect(broken.code).toBe(1);
  });
});

describe('check ci', () => {
  test('--baseline records the entries and --update refuses with no workflow to read', async () => {
    const root = project();
    expect((await checked(['ci'], {root, values: {baseline: true}})).out).toBe('ci baseline: 0 entries recorded');
    const update = await checked(['ci'], {root, values: {update: true}});
    expect([update.err, update.code]).toEqual(['the workflows could not be read, so no entry can be dropped', 1]);
  });

  test('a repository with no workflow has no finding, and an error is printed', async () => {
    const json = await checked(['ci'], {values: {json: true}});
    expect(JSON.parse(json.out).findings).toEqual([]);
    expect((await checked(['ci'])).code).toBe(0);
    const broken = await checked(['ci'], {run: failing('no git')});
    expect(broken.err).toContain('no git');
    expect(broken.code).toBe(1);
  });
});

describe('check coverage', () => {
  const measured = () =>
    project({
      '.forger/testing.json': {test_paths: ['**/*.test.ts'], integration_paths: [], network_modules: [], runtime_calls: [], coverage_report: 'lcov.info', coverage_baseline: '.forger/coverage-baseline.json'},
      'lcov.info': 'SF:src/a.ts\nDA:1,1\nDA:2,0\nLF:2\nLH:1\nend_of_record\n',
    });

  test('--uncovered and --files print the gaps', async () => {
    const root = measured();
    expect((await checked(['coverage'], {root, values: {uncovered: 'src/a.ts'}})).out).toBe('1');
    expect((await checked(['coverage'], {root, values: {files: true}})).out).toContain('src/a.ts');
    const missing = await checked(['coverage'], {values: {files: true}});
    expect(missing.code).toBe(1);
    expect(missing.err).not.toBe('');
  });

  test('--update raises the baseline once', async () => {
    const root = measured();
    const first = await checked(['coverage'], {root, values: {update: true}});
    expect(first.out).toContain('raised to 50.00% of lines');
    expect(JSON.parse(readFileSync(join(root, '.forger/coverage-baseline.json'), 'utf-8'))).toBeDefined();
    expect((await checked(['coverage'], {root, values: {update: true}})).out).toBe('coverage baseline: unchanged');
    expect((await checked(['coverage'], {values: {update: true}})).code).toBe(1);
  });
});

describe('check journeys', () => {
  const journeys = () => project({'.forger/journeys.json': {journeys: [{name: 'a', command: 'x', paths: ['src/**']}]}});

  test('--update records the time of a journey and the check then reports it', async () => {
    const root = journeys();
    const run: CommandRunner = () => 'forger-journey-exit:0\n';
    const updated = await checked(['journeys'], {root, values: {update: true, json: true}, run});
    expect(JSON.parse(updated.out).moved).toEqual(['a']);
    const again = await checked(['journeys'], {root, run});
    expect(again.out).toContain('journey "a": ');
    const json = await checked(['journeys'], {root, values: {json: true}, run});
    expect(JSON.parse(json.out).journeys).toMatchObject([{name: 'a'}]);
  });

  test('a failing journey exits 1, and with no file the command says why', async () => {
    const run: CommandRunner = () => 'forger-journey-exit:1\n';
    const failed = await checked(['journeys'], {root: journeys(), run});
    expect([failed.out.includes('journey "a": failed'), failed.code]).toEqual([true, 1]);
    const refused = await checked(['journeys'], {root: journeys(), values: {update: true}, run});
    expect(refused.code).toBe(1);
    const missing = await checked(['journeys']);
    expect([missing.code, missing.err === '']).toEqual([1, false]);
  });

  test('a journey measured again is printed with each earlier time', async () => {
    const root = project({'.forger/journeys.json': {journeys: [{name: 'a', command: 'x', paths: ['src/**']}]}, '.forger/journeys-baseline.json': {a: 0}});
    const run: CommandRunner = () => {
      Bun.sleepSync(20);
      return 'forger-journey-exit:0\n';
    };
    const slow = await checked(['journeys'], {root, run});
    expect(slow.out).toMatch(/journey "a": [\d.]+s, measured again after [\d.]+s, [\d.]+s/);
    expect(slow.code).toBe(1);
  });
});

describe('check budgets', () => {
  const budgets = () => project({'.forger/budgets.json': {budgets: [{name: 'size', command: 'x', direction: 'down'}]}});

  test('reports, records with --update and then fails a worse number', async () => {
    const root = budgets();
    const measure = (n: number): CommandRunner => () => `${n}\nforger-budget-exit:0\n`;
    const gap = await checked(['budgets'], {root, run: measure(5)});
    expect([gap.out.includes('gap ('), gap.code]).toEqual([true, 0]);
    expect((await checked(['budgets'], {root, values: {update: true}, run: measure(5)})).out).toContain('budget "size": recorded 5');
    const worse = await checked(['budgets'], {root, values: {json: true}, run: measure(9)});
    expect([JSON.parse(worse.out).findings.length, worse.code]).toEqual([1, 1]);
    const refused = await checked(['budgets'], {root, values: {update: true}, run: measure(9)});
    expect(refused.code).toBe(1);
  });

  test('with a file that cannot be read, both forms say why and exit 1', async () => {
    for (const values of [{}, {update: true}]) {
      const r = await checked(['budgets'], {root: project({'.forger/budgets.json': 'not json'}), values});
      expect([r.code, r.err === '']).toEqual([1, false]);
    }
  });
});

describe('check delivery and check safety', () => {
  test('an error is printed and exits 1', async () => {
    const root = project({'.forger/waivers.json': 'not json'});
    const delivery = await checked(['delivery'], {root});
    expect([delivery.code, delivery.err === '']).toEqual([1, false]);
    const safety = await checked(['safety'], {root, run: failing('no git')});
    expect([safety.code, safety.err === '']).toEqual([1, false]);
  });
});

describe('check with the name of a single check', () => {
  test.each(['hooks', 'docs', 'guards', 'commands', 'models', 'arch', 'decisions', 'tests', 'coverage', 'ui'])('check %s prints its violations or the reason it cannot run', async name => {
    const r = await checked([name], {root: project({'.forger/workloop.config.json': {tracker: {kind: 'github'}}})});
    expect(`${r.out}${r.err}`).not.toBe('');
    expect(r.code).toBe(r.out.includes(`${name} check: clean`) ? 0 : 1);
  });

  test('a name that is no check prints the usage', async () => {
    const r = await checked(['nonsense']);
    expect([r.err.startsWith('Usage: check'), r.code]).toEqual([true, 1]);
  });
});

describe('what a check prints beside its violations', () => {
  test('check structure prints each finding by path and line, and recorded ones as warnings', async () => {
    const root = project({'.forger/structure.json': {folder_limit: 1}});
    mkdirSync(join(root, 'src'));
    for (const file of ['a.ts', 'b.ts']) writeFileSync(join(root, 'src', file), '');
    const run: CommandRunner = cmd => (cmd === 'git ls-files' ? 'src/a.ts\nsrc/b.ts\n' : cmd.startsWith('git merge-base') ? 'abc\n' : '');
    const fresh = await checked(['structure'], {root, run, values: {json: true}});
    expect(JSON.parse(fresh.out).findings).toMatchObject([{path: 'src'}]);
    expect(fresh.code).toBe(1);
    await checked(['structure'], {root, run, values: {baseline: true}});
    const recorded = await checked(['structure'], {root, run, values: {json: true}});
    expect(JSON.parse(recorded.out)).toMatchObject({findings: [], warnings: [{path: 'src'}]});
    expect((await checked(['structure'], {root, run})).err).toStartWith('warning: src');
  });

  test('check drafts --json names the drafts it read', async () => {
    const root = project({'d.md': '## Drafted tickets\n\n### Split the thing\n'});
    const r = await checked(['drafts', 'd.md'], {root, values: {json: true}});
    expect(JSON.parse(r.out).drafts).toEqual(['Split the thing']);
    expect(r.code).toBe(1);
  });

  test('check journeys with no journey named says so as a gap', async () => {
    const r = await checked(['journeys'], {root: project({'.forger/journeys.json': {journeys: []}})});
    expect([r.out.includes('gap ('), r.code]).toEqual([true, 0]);
  });

  test('check budgets --update says which members it dropped', async () => {
    const root = project({
      '.forger/budgets.json': {budgets: [{name: 'size', command: 'measure', direction: 'down', members: 'list-members'}]},
      '.forger/budgets-baseline.json': {'size/gone': 4, 'size/kept': 1, size: 5},
    });
    const run: CommandRunner = cmd => (cmd.includes('list-members') ? 'kept\nforger-budget-exit:0\n' : 'kept 1\nforger-budget-exit:0\n');
    const r = await checked(['budgets'], {root, values: {update: true}, run});
    expect(r.out).toContain('its member is no longer listed');
  });

  test('check delivery prints a gap for the placeholder, and beside the findings with --json', async () => {
    const root = project({'.forger/deliver.json': {check: PLACEHOLDER_CHECK, commands: []}});
    const text = await checked(['delivery'], {root});
    expect(text.out).toContain('gap (');
    const json = await checked(['delivery'], {root, values: {json: true}});
    expect(JSON.parse(json.out)).toBeInstanceOf(Array);
    expect(json.err).toContain('gap (');
  });
});
