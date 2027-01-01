import {afterEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {TrackerWrite} from '../ports';
import {fakeContext} from './fake-context.test';
import {replay} from './replay';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function requests(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'forger-replay-'));
  dirs.push(dir);
  const file = join(dir, 'requests.json');
  writeFileSync(file, text);
  return file;
}

const SET = JSON.stringify({requests: [{id: 'a', title: 'First', body: 'one'}, {id: 'b', title: 'Second', body: 'two', blockedBy: ['a']}]});

function context(values: Record<string, unknown>) {
  const filed: Extract<TrackerWrite, {kind: 'file'}>[] = [];
  const blocks: TrackerWrite[] = [];
  const tracker = {
    queue: 'tracker',
    apply: (write: TrackerWrite) => {
      if (write.kind !== 'file') {
        blocks.push(write);
        return '';
      }
      filed.push(write);
      return `https://example.invalid/issues/${filed.length}\n`;
    },
    links: (n: number) => ({ref: `ref-${n}`, body: filed[n - 1]?.body ?? '', native: []}),
  };
  return {filed, blocks, ...fakeContext({values, config: {tracker: {label: 'ready'}}, tracker: () => tracker})};
}

describe('replay', () => {
  test('files the requests in order and links each blocker', () => {
    const c = context({file: requests(SET)});
    replay.run(c.ctx);
    expect(c.filed.map(f => [f.title, f.labels?.includes('ready')])).toEqual([['First', true], ['Second', true]]);
    expect(c.blocks).toEqual([{kind: 'block', blocked: 'ref-2', blocker: 'ref-1'}]);
    expect(c.out).toEqual(['#1 First\n#2 Second (blocked by #1)']);
    expect(c.codes).toEqual([]);
  });

  test('--json prints what was filed', () => {
    const c = context({file: requests(SET), json: true});
    replay.run(c.ctx);
    expect(JSON.parse(c.out[0] ?? '').map((f: {number: number; blockedBy: number[]}) => [f.number, f.blockedBy])).toEqual([[1, []], [2, [1]]]);
  });

  test('--dry-run prints the plan and files nothing', () => {
    const c = context({file: requests(SET), 'dry-run': true});
    replay.run(c.ctx);
    expect(c.out).toEqual(['1. First\n2. Second (after a)']);
    const json = context({file: requests(SET), 'dry-run': true, json: true});
    replay.run(json.ctx);
    expect(JSON.parse(json.out[0] ?? '').map((p: {position: number}) => p.position)).toEqual([1, 2]);
    expect([...c.filed, ...json.filed]).toEqual([]);
  });

  test('refuses no file, an invalid set and a file it cannot read', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{}, 'Usage: replay --file'],
      [{file: requests('{}')}, 'is not a valid request set:\n  "requests" must be a non-empty array'],
      [{file: '/no/such/requests.json'}, 'replay: ENOENT'],
    ];
    for (const [values, said] of cases) {
      const c = context(values);
      replay.run(c.ctx);
      expect(c.err.join('\n')).toContain(said);
      expect(c.codes).toEqual([1]);
      expect(c.filed).toEqual([]);
    }
  });
});

describe('replay --refusals', () => {
  test('prints one line for each bad merge and leaves the exit code alone', async () => {
    const {ctx, out, codes} = context({refusals: true});
    await replay.run(ctx);
    expect(out.join('\n')).toContain('refused: a pull request with a red gate');
    expect(codes).toEqual([]);
  });

  test('--json prints the report', async () => {
    const {ctx, out} = context({refusals: true, json: true});
    await replay.run(ctx);
    expect(JSON.parse(out.join('')).ok).toBe(true);
  });
});
