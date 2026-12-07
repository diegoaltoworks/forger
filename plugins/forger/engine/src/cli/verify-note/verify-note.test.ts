import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {VERIFY_RUN_VAR} from '../../loop';
import type {CommandContext} from '../command';
import {verifyNote} from '.';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

async function note(env: Record<string, string>, values: Record<string, unknown>) {
  const error = spyOn(console, 'error').mockImplementation(() => {});
  const log = spyOn(console, 'log').mockImplementation(() => {});
  const before = process.exitCode;
  process.exitCode = 0;
  try {
    await verifyNote.run({values, deps: {env}} as unknown as CommandContext);
    return {exit: process.exitCode, errors: error.mock.calls.flat().join('\n')};
  } finally {
    process.exitCode = before ?? 0;
    error.mockRestore();
    log.mockRestore();
  }
}

describe('verify-note', () => {
  test('verify-note outside a verify run is refused', async () => {
    const result = await note({}, {criterion: 'c1', result: 'met', evidence: ['command:bun test']});
    expect(result.exit).toBe(1);
    expect(result.errors).toContain('refused outside a verify run');
  });

  test('inside a run it keeps a judgement whose evidence the copy holds', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-note-test-'));
    dirs.push(root);
    writeFileSync(join(root, 'a.ts'), 'one\n');
    const notes = join(root, 'verdicts', 'notes.jsonl');
    const env = {[VERIFY_RUN_VAR]: JSON.stringify({notes, log: join(root, 'none.jsonl'), root, criteria: [{id: 'c1', text: 'first'}]})};
    expect((await note(env, {criterion: 'c1', result: 'met', evidence: ['command:bun test']})).exit).toBe(1);
    expect(existsSync(notes)).toBe(false);
    expect((await note(env, {criterion: 'c1', result: 'met', evidence: ['file:a.ts:1']})).exit).toBe(0);
    expect(JSON.parse(readFileSync(notes, 'utf-8'))).toMatchObject({criterion: 'c1', verdict: 'met', text: 'first'});
  });
});
