import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {loadUiConfig, runBaselineCheck} from '../../checks';
import type {CommandRunner} from '../../ports';
import type {DeskItem} from '../../supervisor';
import {BASELINE_MANIFEST, baselinePath, encodePng} from '../../ui';
import {main} from '../main';
import {verdictsFolder} from '../../loop';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-desk-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'github'}}));
  process.chdir(root);
  return root;
}

const REPO = 'https://example.test/repo';

interface Fake {
  issues?: Array<{number: number; title: string; labels: string[]}>;
  reviews?: object[];
  env?: Record<string, string>;
  /** Open intake issues as the backlog query returns them. */
  backlog?: object[];
}

async function cli(argv: string[], fake: Fake = {}): Promise<{commands: string[]; out: string; err: string}> {
  const commands: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const run: CommandRunner = cmd => {
    commands.push(cmd);
    if (cmd.startsWith('gh api graphql')) return JSON.stringify([{data: {repository: {issues: {nodes: fake.backlog ?? []}}}}]);
    if (cmd.startsWith('gh issue list')) {
      const label = /--label '?([^' ]+)'?/.exec(cmd)?.[1];
      const found = (fake.issues ?? []).filter(i => label === undefined || i.labels.includes(label));
      return JSON.stringify(found.map(i => ({...i, labels: i.labels.map(name => ({name})), body: ''})));
    }
    if (cmd.startsWith('gh pr list --state open --label owner-review')) return JSON.stringify(fake.reviews ?? []);
    if (cmd.startsWith('gh pr list')) return '[]';
    if (cmd.startsWith('gh repo view')) return `${REPO}\n`;
    return '';
  };
  const log = spyOn(console, 'log').mockImplementation(m => void out.push(String(m)));
  const error = spyOn(console, 'error').mockImplementation(m => void err.push(String(m)));
  try {
    await main(argv, {run, env: fake.env ?? {}});
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {commands, out: out.join('\n'), err: err.join('\n')};
}

async function items(fake: Fake = {}): Promise<DeskItem[]> {
  return (JSON.parse((await cli(['desk', '--json'], fake)).out) as {items: DeskItem[]}).items;
}

const REVIEW = {number: 9, title: 'the change', url: `${REPO}/pull/9`, headRefName: 'feat/issue-7', headRefOid: 'abc'};

function tree(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) Object.assign(files, tree(path));
    else files[path] = readFileSync(path, 'base64');
  }
  return files;
}

describe('desk', () => {
  test('desk lists a pull request the owner reviews with the approve and send-back commands', async () => {
    const root = project();
    mkdirSync(verdictsFolder(root), {recursive: true});
    writeFileSync(join(verdictsFolder(root), 'pr-9-abc.json'), '{}');
    const item = (await items({reviews: [REVIEW]})).find(i => i.kind === 'review');
    expect(item?.number).toBe(9);
    expect(item?.answer).toEqual(['approve 7', 'send-back --pr 9 "<why>"']);
    expect(item?.evidence.slice(0, 2)).toEqual([REVIEW.url, `${REVIEW.url}/checks`]);
    expect(item?.evidence[2]).toEndWith('pr-9-abc.json');
  });

  test('desk lists a ticket with a question with the decide command', async () => {
    project();
    const item = (await items({issues: [{number: 4, title: 'which way', labels: ['needs-info']}]})).find(i => i.kind === 'question');
    expect(item).toEqual(expect.objectContaining({number: 4, answer: ['decide 4 "<text>"'], evidence: [`${REPO}/issues/4`]}));
  });

  test('desk lists a changed baseline with its diff image and the ui approve command', async () => {
    const root = project();
    const file = 'docs/screenshots/empty-cart-phone-light.png';
    const image = (value: number) => encodePng({width: 2, height: 2, data: new Uint8Array(16).fill(value)});
    writeFileSync(join(root, '.forger/ui.json'), JSON.stringify({paths: ['a'], start: 's', routes: ['/'], viewports: [{name: 'phone', width: 2, height: 2}], themes: ['light'], states: [{name: 'empty-cart', route: '/cart'}]}));
    for (const [path, value] of [[file, 0], [baselinePath(file), 255]] as const) {
      mkdirSync(join(root, path, '..'), {recursive: true});
      writeFileSync(join(root, path), image(value));
    }
    writeFileSync(join(root, BASELINE_MANIFEST), JSON.stringify({approved: [{name: 'empty-cart', approved_by: 'o', files: [file]}]}));

    const before = (await items()).find(i => i.kind === 'baseline');
    expect(before?.because).toContain('check ui');
    expect(existsSync(join(root, 'docs/screenshots/empty-cart-phone-light.diff.png'))).toBe(false);

    runBaselineCheck(root, loadUiConfig(root));
    const item = (await items()).find(i => i.kind === 'baseline');
    expect(item?.evidence).toEqual([file, baselinePath(file), 'docs/screenshots/empty-cart-phone-light.diff.png']);
    expect(item?.answer).toEqual(['ui approve empty-cart']);
  });

  test('desk lists an open issue with no label as untriaged', async () => {
    project();
    const found = await items({issues: [{number: 3, title: 'a report', labels: []}, {number: 5, title: 'queued', labels: ['ready-for-agent']}]});
    const untriaged = found.filter(i => i.kind === 'untriaged');
    expect(untriaged.map(i => i.number)).toEqual([3]);
    expect(untriaged[0]?.answer).toEqual([]);
    expect(untriaged[0]?.recommendation).toStartWith('triage it');
  });

  test('desk does not move the last-report marker', async () => {
    const root = project();
    await cli(['report']);
    const before = tree(root);
    expect(Object.keys(before).some(f => f.endsWith('last-report.json'))).toBe(true);
    await Bun.sleep(5);
    const {commands} = await cli(['desk'], {reviews: [REVIEW]});
    expect(tree(root)).toEqual(before);
    expect(commands.filter(c => /^gh (issue|pr) (edit|comment|create|close)/.test(c))).toEqual([]);
  });

  test('desk lists what blocks the most work first', async () => {
    const root = project();
    writeFileSync(join(root, '.forger', 'HALT'), 'a gate is red');
    const found = await items({issues: [{number: 4, title: 'which way', labels: ['needs-info']}, {number: 3, title: 'a report', labels: []}], reviews: [REVIEW]});
    expect(found.map(i => i.kind).slice(0, 3)).toEqual(['halt', 'review', 'question']);
    expect(found.at(-1)?.kind).toBe('untriaged');
  });

  test('desk gives each item a severity from its kind and labels', async () => {
    const root = project();
    writeFileSync(join(root, '.forger', 'HALT'), 'a gate is red');
    const found = await items({
      issues: [
        {number: 4, title: 'urgent', labels: ['needs-info', 'P0']},
        {number: 5, title: 'broken', labels: ['needs-info', 'bug']},
        {number: 6, title: 'later', labels: ['needs-info']},
        {number: 3, title: 'a report', labels: []},
      ],
      reviews: [REVIEW],
    });
    expect(found.filter(i => i.kind !== 'anomaly').map(i => [i.kind, i.number, i.severity])).toEqual([
      ['halt', null, 'high'],
      ['review', 9, 'medium'],
      ['question', 4, 'high'],
      ['question', 5, 'medium'],
      ['question', 6, 'low'],
      ['untriaged', 3, 'low'],
    ]);
  });

  test('a pull request to review takes the severity of its ticket', async () => {
    project();
    const found = await items({issues: [{number: 7, title: 'its ticket', labels: ['P0']}], reviews: [REVIEW]});
    expect(found.find(i => i.kind === 'review')?.severity).toBe('high');
  });

  test('an item that other tickets wait for is high severity', async () => {
    project();
    const labels = (name: string) => ({totalCount: 1, nodes: [{name}]});
    const waiting = {number: 8, state: 'OPEN', body: '', labels: labels('ready-for-agent'), blockedBy: {totalCount: 1, nodes: [{number: 4, state: 'OPEN', labels: labels('needs-info')}]}};
    const found = await items({issues: [{number: 4, title: 'which way', labels: ['needs-info']}, {number: 6, title: 'later', labels: ['needs-info']}], backlog: [waiting]});
    expect(found.filter(i => i.kind === 'question').map(i => [i.number, i.severity])).toEqual([[4, 'high'], [6, 'low']]);
  });

  test('desk refuses a worker', async () => {
    project();
    const {commands, out, err} = await cli(['desk'], {env: {FORGER_ROLE: 'worker', FORGER_TICKET: 'issue-7'}});
    expect(err).toContain('desk:');
    expect(out).toBe('');
    expect(commands.filter(c => c.startsWith('gh'))).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  test('desk prints numbered blocks and the report keeps the three fields', async () => {
    project();
    const fake = {issues: [{number: 4, title: 'which way', labels: ['needs-info']}], reviews: [REVIEW]};
    const text = (await cli(['desk'], fake)).out;
    expect(text).toContain('answer: decide 4 "<text>"');
    expect(text).toMatch(/^1\. \[/);
    const report = JSON.parse((await cli(['report', '--json'], fake)).out) as {waiting_on_owner: object[]};
    const listed = (await items(fake)).map(({question, recommendation, because}) => ({question, recommendation, because}));
    expect(report.waiting_on_owner).toHaveLength(listed.length);
    expect(report.waiting_on_owner).toEqual(expect.arrayContaining(listed));
  });
});
