import {describe, expect, test} from 'bun:test';

import type {CommandRunner} from '../../ports';
import {HARNESSES} from '../../adapters';
import {DEFAULT_GUARD_PATHS, guardFilesTouched, guardHoldReason} from './files';
import {mergePr} from '../merge';

describe('guard files', () => {
  test('the defaults hold with no project paths', () => {
    expect(guardFilesTouched(['.forger/hooks.json', '.claude/settings.json', '.forger/workloop.config.json', '.github/workflows/ci.yml', 'src/app.ts'])).toEqual(['.forger/hooks.json', '.claude/settings.json', '.forger/workloop.config.json', '.github/workflows/ci.yml']);
  });

  test('a project adds paths and cannot remove the defaults', () => {
    expect(guardFilesTouched(['deploy/prod.yml', '.forger/hooks.json'], ['deploy/**'])).toEqual(['deploy/prod.yml', '.forger/hooks.json']);
    expect(DEFAULT_GUARD_PATHS.length).toBeGreaterThan(0);
  });

  test('a change that touches none gives no reason, one that does names the files and the pull request', () => {
    expect(guardHoldReason([], 4)).toBeNull();
    expect(guardHoldReason(['.forger/hooks.json'], 4)).toContain('PR #4 touches a guard file (.forger/hooks.json)');
  });
});

describe('a pull request that touches a guard file is held for the owner', () => {
  const calls: string[] = [];
  const run: CommandRunner = cmd => {
    calls.push(cmd);
    return '';
  };
  const base = {pr: 9, baseBranch: 'main', verdictsDir: '/nonexistent', timeoutMs: 1000, pollMs: 10, sleep: async () => {}};

  test('whatever the ticket says, the tool refuses and names the files', async () => {
    const r = await mergePr(run, {...base, mode: 'when green', guardFiles: () => ['.github/workflows/ci.yml']});
    expect(r.merged).toBe(false);
    expect(r.reason).toContain('touches a guard file (.github/workflows/ci.yml)');
    expect(calls.some(c => c.startsWith('gh pr merge'))).toBe(false);
  });

  test('a diff that cannot be read holds it too', async () => {
    const r = await mergePr(run, {
      ...base,
      guardFiles: () => {
        throw new Error('no network');
      },
    });
    expect(r.merged).toBe(false);
    expect(r.reason).toContain('could not be read');
  });
});

test('the hook file of every harness is a guard file', () => {
  const files = HARNESSES.flatMap(h => (h.hooks ? [h.hooks.path] : []));
  expect(files).toHaveLength(HARNESSES.length);
  for (const file of files) expect(guardHoldReason(guardFilesTouched([file]), 7)).toContain(file);
});
