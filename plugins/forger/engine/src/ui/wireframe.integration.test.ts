import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join, resolve} from 'path';

import {playwrightAuditor, staticAppServer} from '../adapters';
import {runDocsCheck} from '../checks';
import {COMMANDS, type CommandContext} from '../cli';
import type {AccessibilityAuditor, Screenshotter} from '../ports';
import {runScreenshots} from './capture';
import {parseUiConfig} from './ui-config';
import {WireframeError, wireframePlan} from './wireframe';

const PACK = resolve(import.meta.dir, '../../../packs/ui/files');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const base = parseUiConfig(JSON.stringify({paths: ['src/**'], start: 'bun run dev', url: 'http://localhost:3000'}));

describe('wireframePlan', () => {
  test('serves docs/design and captures the ticket page light only, beside it', () => {
    const plan = wireframePlan(base, 'issue-44', 4100);
    expect(plan).toMatchObject({dir: 'docs/design/issue-44/', root: 'docs/design/', page: 'issue-44/index.html'});
    expect(plan.config).toMatchObject({url: 'http://127.0.0.1:4100', routes: ['/issue-44/'], themes: ['light']});
    expect(plan.config.viewports).toEqual(base.viewports);
  });
  test('captures the ticket page only, not the states of the app', () => {
    const app = parseUiConfig(JSON.stringify({paths: ['a'], start: 's', url: 'http://localhost:1', states: [{name: 'empty', assert: {visible: '.x'}}]}));
    expect(wireframePlan(app, 'issue-44', 4100).config.states).toEqual([]);
  });
  for (const bad of ['', '../x', 'a/b', '-x', 'A', 'a..b/', '.hidden']) {
    test(`rejects "${bad}"`, () => expect(() => wireframePlan(base, bad, 1)).toThrow(WireframeError));
  }
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-wire-'));
  dirs.push(root);
  mkdirSync(join(root, 'docs/design/example'), {recursive: true});
  writeFileSync(join(root, 'docs/design/wireframe.css'), readFileSync(join(PACK, 'wireframe.css')));
  writeFileSync(join(root, 'docs/design/example/index.html'), readFileSync(join(PACK, 'example.html')));
  return root;
}

const pageWriter: Screenshotter = {
  async capture(shots) {
    for (const s of shots) {
      const page = await (await fetch(s.url)).text();
      const css = await (await fetch(new URL('../wireframe.css', s.url))).text();
      mkdirSync(dirname(s.file as string), {recursive: true});
      writeFileSync(s.file as string, `${page.includes('<main class="wf-screen">')}|${css.includes('.wf-box')}|${s.width}x${s.height}`);
    }
  },
};

describe('the shipped example wireframe', () => {
  test('is served with its stylesheet and captured beside the page', async () => {
    const root = project();
    const port = Bun.serve({port: 0, fetch: () => new Response('')});
    const free = port.port as number;
    port.stop(true);
    const plan = wireframePlan(base, 'example', free);
    const report = await runScreenshots(plan.config, root, staticAppServer(join(root, plan.root), free), pageWriter, plan.dir);
    expect(report.files).toEqual(['docs/design/example/example-phone-light.png', 'docs/design/example/example-desktop-light.png']);
    expect(readFileSync(join(root, report.files[0] ?? ''), 'utf-8')).toBe('true|true|390x844');
    await expect(fetch(`http://127.0.0.1:${free}/`, {signal: AbortSignal.timeout(1000)})).rejects.toThrow();
  });

  test('passes check docs', () => {
    const root = project();
    const files = 'docs/design/wireframe.css\ndocs/design/example/index.html';
    expect(runDocsCheck(root, () => files, ['base', 'docs'])).toEqual([]);
  });
});

/** Runs `screenshot --wireframe example` over a real static server, with the given auditor. */
async function shootExample(auditor: AccessibilityAuditor, json = false) {
  const root = project();
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger/ui.json'), JSON.stringify({paths: ['src/**'], start: 'bun run dev', url: 'http://localhost:3000'}));
  const out: string[] = [];
  const err: string[] = [];
  const codes: number[] = [];
  const ctx = {
    values: {wireframe: 'example', json},
    projectRoot: root,
    adapters: {staticAppServer, playwrightScreenshotter: () => pageWriter, playwrightAuditor: () => auditor},
    out: (text: string) => void out.push(text),
    err: (text: string) => void err.push(text),
    setExitCode: (code: number) => void codes.push(code),
  } as unknown as CommandContext;
  const screenshot = COMMANDS.find(c => c.name === 'screenshot');
  if (!screenshot) throw new Error('no screenshot command');
  await screenshot.run(ctx);
  return {out, err, codes, root};
}

/** Stands in for axe: fetches the served frame and reports a contrast violation on each capture. */
const lowContrast: AccessibilityAuditor = {
  async audit(pages) {
    return Promise.all(
      pages.map(async request => {
        expect((await fetch(request.url)).status).toBe(200);
        const violation = {id: 'color-contrast', impact: 'serious' as const, help: 'Elements must meet contrast', nodes: [{target: ['.wf-note']}]};
        return {request, results: {violations: [violation], incomplete: [{...violation, id: 'target-size'}]}};
      })
    );
  },
  keyboard: async () => [], motion: async () => [],
};

const IMAGES = ['docs/design/example/example-phone-light.png', 'docs/design/example/example-desktop-light.png'];

describe('screenshot --wireframe audits the frame', () => {
  test('a frame with low contrast exits 1 and still writes its images', async () => {
    const fake = await shootExample(lowContrast);
    expect(fake.codes).toEqual([1]);
    for (const image of IMAGES) expect(existsSync(join(fake.root, image))).toBe(true);
    const printed = fake.err.join('\n');
    expect(printed).toContain('color-contrast');
    expect(printed).toContain('390px, light');
    expect(printed).toContain('1280px, light');
    expect(printed).toContain('warning /example/');
    expect(fake.out.join('')).toBe(IMAGES.join('\n'));
  });

  test('--json carries the findings and is not ok', async () => {
    const fake = await shootExample(lowContrast, true);
    const report = JSON.parse(fake.out.join(''));
    expect(report).toMatchObject({ok: false, audit: {audited: true}});
    expect(report.audit.findings.map((f: {rule: string}) => f.rule)).toEqual(['color-contrast', 'color-contrast']);
  });

  test('a frame that could not be audited says so', async () => {
    const noAxe = playwrightAuditor(tmpdir(), () => ({chromium: {launch: () => Promise.reject(new Error('never reached'))}}));
    const fake = await shootExample(noAxe);
    expect(fake.codes).toEqual([]);
    expect(fake.err.join('')).toContain('not audited');
    expect(fake.err.join('')).toContain('axe-core is not installed');
    for (const image of IMAGES) expect(existsSync(join(fake.root, image))).toBe(true);

    const report = JSON.parse((await shootExample(noAxe, true)).out.join(''));
    expect(report).toMatchObject({ok: true, audit: {audited: false, findings: []}});
  });

  test('an auditor that fails for another reason is not swallowed', async () => {
    const broken: AccessibilityAuditor = {audit: () => Promise.reject(new Error('boom')), keyboard: async () => [], motion: async () => []};
    await expect(shootExample(broken)).rejects.toThrow('boom');
  });
});

describe('staticAppServer', () => {
  test('never serves outside its folder', async () => {
    const root = project();
    writeFileSync(join(root, 'secret.txt'), 'secret');
    const probe = Bun.serve({port: 0, fetch: () => new Response('')});
    const port = probe.port as number;
    probe.stop(true);
    const server = staticAppServer(join(root, 'docs/design'), port);
    await server.start('');
    try {
      expect((await fetch(`http://127.0.0.1:${port}/wireframe.css`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${port}/example/`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${port}/%2e%2e/%2e%2e/secret.txt`)).status).toBe(404);
      expect((await fetch(`http://127.0.0.1:${port}/nope`)).status).toBe(404);
    } finally {
      await server.stop();
    }
    expect(existsSync(join(root, 'secret.txt'))).toBe(true);
  });
});
