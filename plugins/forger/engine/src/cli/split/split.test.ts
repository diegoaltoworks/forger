import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-split-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'github', label: 'ready-for-agent'}}));
  process.chdir(root);
  return root;
}

/** A tracker that keeps what it is told to file and answers with it. */
function tracker(): {run: CommandRunner; calls: string[]; filed: Array<{number: number; title: string; body: string; labels: never[]}>} {
  const calls: string[] = [];
  const filed: Array<{number: number; title: string; body: string; labels: never[]}> = [];
  const run: CommandRunner = cmd => {
    calls.push(cmd);
    if (cmd.startsWith('gh issue view 7 --json labels')) return 'needs-info';
    if (cmd.startsWith('gh issue list')) return JSON.stringify(filed);
    const create = cmd.match(/^gh issue create --title '([^']*)' --body '([^']*)'/);
    if (create) {
      const number = 101 + filed.length;
      filed.push({number, title: create[1] ?? '', body: create[2] ?? '', labels: []});
      return `https://example.test/o/r/issues/${number}\n`;
    }
    return '';
  };
  return {run, calls, filed};
}

async function cli(argv: string[], run: CommandRunner): Promise<{out: string; err: string; code: number}> {
  const out: string[] = [];
  const err: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')));
  process.exitCode = 0;
  try {
    await main(argv, {run});
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {out: out.join('\n'), err: err.join('\n'), code: Number(process.exitCode ?? 0)};
}

const decline = ['decline', '--ticket', 'issue-7', '--reason', 'too-large', '--detail', 'two things'];
const withParts = [...decline, '--part', 'First half', '--part', 'Second half'];
const recordOf = (root: string) => JSON.parse(readFileSync(join(root, '.forger', 'declined.json'), 'utf-8'));
const commentOf = (calls: string[]): string => calls.find(c => c.startsWith('gh issue comment')) as string;

describe('decline --part', () => {
  test('decline with parts keeps them in the record and lists them on the ticket', async () => {
    const root = project();
    const t = tracker();
    expect((await cli(withParts, t.run)).code).toBe(0);
    expect(recordOf(root).parts).toEqual(['First half', 'Second half']);
    expect(commentOf(t.calls)).toContain('## Suggested split\n\n- [ ] First half\n- [ ] Second half\n\n');
  });

  test('decline with no part behaves as today', async () => {
    const root = project();
    const t = tracker();
    expect((await cli(decline, t.run)).code).toBe(0);
    expect(Object.keys(recordOf(root))).toEqual(['ticket', 'reason', 'detail', 'at']);
    expect(commentOf(t.calls)).toBe(
      "gh issue comment 7 --body 'The loop declined this ticket (too-large).\n\ntwo things\n\nEdit the issue to answer this, then relabel it ready-for-agent.'"
    );
  });

  test('an empty part is refused before anything is written', async () => {
    project();
    const t = tracker();
    const r = await cli([...decline, '--part', '  '], t.run);
    expect(r.err).toContain('--part needs a title');
    expect(t.calls).toEqual([]);
  });
});

describe('split', () => {
  test('split files one draft issue for each part, with no intake label, naming the ticket it came from', async () => {
    project();
    const t = tracker();
    await cli(withParts, t.run);
    const r = await cli(['split', '7', '--json'], t.run);
    expect(JSON.parse(r.out)).toEqual({issue: 7, filed: [101, 102]});
    expect(t.filed.map(f => f.title)).toEqual(['First half', 'Second half']);
    for (const f of t.filed) expect(f.body).toStartWith(`Split from #7: ${f.title}\n`);
    const creates = t.calls.filter(c => c.startsWith('gh issue create'));
    expect(creates.some(c => c.includes('--label') || c.includes('ready-for-agent'))).toBe(false);
  });

  test('split run twice files nothing the second time', async () => {
    project();
    const t = tracker();
    await cli(withParts, t.run);
    await cli(['split', '7'], t.run);
    const again = await cli(['split', '7', '--json'], t.run);
    expect(again.code).toBe(0);
    expect(JSON.parse(again.out).filed).toEqual([]);
    expect(t.filed).toHaveLength(2);
  });

  test('split of a ticket with no recorded parts exits 1 and files nothing', async () => {
    project();
    const t = tracker();
    await cli(decline, t.run);
    const r = await cli(['split', '7'], t.run);
    expect(r.code).toBe(1);
    expect(r.err).toContain('no parts are recorded');
    expect(t.filed).toEqual([]);
  });
});
