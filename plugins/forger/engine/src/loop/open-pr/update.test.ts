import {describe, expect, test} from 'bun:test';

import type {CommandResult} from '../../ports';
import type {PrFact} from '../pr-checks';
import {behindState, updateBranch, waitForNewHead} from './update';

const answers = (by: Record<string, string>, seen: string[] = []) => (cmd: string): string => {
  seen.push(cmd);
  return Object.entries(by).find(([part]) => cmd.includes(part))?.[1] ?? '';
};
const exits = (exitCode: number, stderr = '', seen: string[] = []) => (cmd: string): CommandResult => (seen.push(cmd), {exitCode, stdout: '', stderr});

const fact = (head: string, checks: PrFact['checks']): PrFact => ({number: 75, state: 'OPEN', merged: false, checks, checks_ok: checks === 'success', failing_checks: checks === 'failure' ? ['gates'] : [], head});

describe('behindState', () => {
  test('counts the commits of the base the head lacks and reads the conflict', () => {
    const seen: string[] = [];
    expect(behindState(answers({compare: '2', mergeable: 'MERGEABLE'}, seen), {number: 75, head: 'abc'}, 'main')).toEqual({behind: true, conflicting: false});
    expect(seen[0]).toContain('compare/main...abc');
    expect(behindState(answers({compare: '0', mergeable: 'CONFLICTING'}), {number: 75, head: 'abc'}, 'main')).toEqual({behind: false, conflicting: true});
  });

  test('an answer that cannot be read is neither', () => {
    expect(behindState(answers({}), {number: 75, head: 'abc'}, 'main')).toEqual({behind: false, conflicting: false});
    expect(behindState(answers({compare: '3'}), {number: 75, head: null}, 'main').behind).toBe(false);
  });
});

describe('updateBranch', () => {
  test('merges the base into the branch, never by rebase', () => {
    const seen: string[] = [];
    expect(updateBranch(answers({headRefOid: 'abc'}), exits(0, '', seen), 75, 'main')).toEqual({updated: true, from: 'abc'});
    expect(seen).toEqual(['gh pr update-branch 75']);
  });

  test('a refusal carries what gh said, or that the branch conflicts', () => {
    expect(updateBranch(answers({headRefOid: 'abc'}), exits(1, 'no permission'), 75, 'main')).toEqual({updated: false, reason: 'its branch could not be updated from main: no permission'});
    expect(updateBranch(answers({headRefOid: 'abc', mergeable: 'CONFLICTING'}), exits(1), 75, 'main')).toEqual({updated: false, reason: 'it conflicts with the base branch'});
  });

  test('an unreadable head updates nothing', () => {
    const seen: string[] = [];
    expect(updateBranch(answers({}), exits(0, '', seen), 75, 'main').updated).toBe(false);
    expect(seen).toEqual([]);
  });
});

describe('waitForNewHead', () => {
  const wait = (reads: (PrFact | null)[]) => {
    let at = 0;
    return waitForNewHead(() => reads[Math.min(at++, reads.length - 1)] ?? null, 'old', {timeoutMs: 30, pollMs: 10, sleep: async () => {}});
  };

  test('the old head and unfinished checks are waited past', async () => {
    expect(await wait([fact('old', 'success'), null, fact('new', 'pending'), fact('new', 'success')])).toEqual({checks: 'success', failing_checks: [], head: 'new'});
    expect(await wait([fact('new', 'failure')])).toEqual({checks: 'failure', failing_checks: ['gates'], head: 'new'});
  });

  test('a head that never moves ends as pending at the limit', async () => {
    expect(await wait([fact('old', 'success')])).toEqual({checks: 'pending', failing_checks: []});
  });
});
