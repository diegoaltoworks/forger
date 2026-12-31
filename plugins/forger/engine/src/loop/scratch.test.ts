import {afterEach, describe, expect, test} from 'bun:test';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {dropCheckout, gcVerifyCheckouts, makeOwnedCheckout, markCheckout, formatBytes, freeBytes, isOutOfSpace, makeScratch, outOfSpaceMessage, removeScratch} from './scratch';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

describe('isOutOfSpace', () => {
  test('knows the codes and the messages of a full disk or quota', () => {
    expect(isOutOfSpace(Object.assign(new Error('x'), {code: 'ENOSPC'}))).toBe(true);
    expect(isOutOfSpace(Object.assign(new Error('x'), {code: 'EDQUOT'}))).toBe(true);
    expect(isOutOfSpace(new Error('write /tmp/a: No space left on device'))).toBe(true);
    expect(isOutOfSpace(new Error('error: Disk quota exceeded'))).toBe(true);
    expect(isOutOfSpace(new Error('bun install failed: EDQUOT'))).toBe(true);
  });

  test('anything else is not', () => {
    expect(isOutOfSpace(new Error('fatal: bad object'))).toBe(false);
    expect(isOutOfSpace(Object.assign(new Error('x'), {code: 'EACCES'}))).toBe(false);
    expect(isOutOfSpace(null)).toBe(false);
  });
});

describe('outOfSpaceMessage', () => {
  test('names the folder, the free space and the cause', () => {
    expect(outOfSpaceMessage('/p/.forger/tmp', 1536, 'EDQUOT')).toBe('out of space in /p/.forger/tmp (1.5 KiB free): EDQUOT');
    expect(outOfSpaceMessage('/p/.forger/tmp', null, 'EDQUOT')).toBe('out of space in /p/.forger/tmp (free space unknown): EDQUOT');
  });

  test('formats bytes in binary units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3.0 GiB');
  });
});

describe('scratch folders', () => {
  test('are made under a root that is created when missing, and removed with their contents', () => {
    const base = mkdtempSync(join(tmpdir(), 'forger-scratch-test-'));
    dirs.push(base);
    const dir = makeScratch(join(base, 'tmp'), 'verify-1-');
    expect(dir.startsWith(join(base, 'tmp', 'verify-1-'))).toBe(true);
    writeFileSync(join(dir, 'f'), 'x');
    removeScratch(dir);
    expect(existsSync(dir)).toBe(false);
  });

  test('the free space of a real folder is a number, of a missing one null', () => {
    expect(typeof freeBytes(tmpdir())).toBe('number');
    expect(freeBytes('/no/such/folder/here')).toBeNull();
  });
});

describe('verify checkouts', () => {
  function tmp(): string {
    const d = mkdtempSync(join(tmpdir(), 'gc-test-'));
    dirs.push(d);
    return d;
  }
  test('gc removes a verify checkout of a dead verify and never one of a live verify', () => {
    const t = tmp();
    try {
      const dead = join(t, 'verify-1-aaaa');
      const live = join(t, 'verify-2-bbbb');
      for (const d of [dead, live]) mkdirSync(d);
      markCheckout(dead, 111);
      markCheckout(live, 222);
      const calls: string[] = [];
      const r = gcVerifyCheckouts(cmd => (calls.push(cmd), ''), t, {isAlive: pid => pid === 222});
      expect(existsSync(dead)).toBe(false);
      expect(existsSync(`${dead}.pid`)).toBe(false);
      expect(existsSync(live)).toBe(true);
      expect(r.removed.map(l => l.what)).toEqual([`verify checkout ${dead}`]);
      expect(r.kept.map(l => l.why).join()).toContain('running');
    } finally {
      rmSync(t, {recursive: true, force: true});
    }
  });
  test('a checkout with no owner marker is taken as dead; other folders are left alone', () => {
    const t = tmp();
    try {
      mkdirSync(join(t, 'verify-3-cccc'));
      mkdirSync(join(t, 'other'));
      gcVerifyCheckouts(() => '', t, {isAlive: () => true});
      expect(existsSync(join(t, 'verify-3-cccc'))).toBe(false);
      expect(existsSync(join(t, 'other'))).toBe(true);
    } finally {
      rmSync(t, {recursive: true, force: true});
    }
  });
  test('a new owned checkout is kept by a sweep while its owner is alive', () => {
    const t = tmp();
    const dir = makeOwnedCheckout(t, 'verify-5-', 333);
    expect(gcVerifyCheckouts(() => '', t, {isAlive: pid => pid === 333}).kept).toHaveLength(1);
    expect(existsSync(dir)).toBe(true);
  });
  test('a checkout git does not know is removed as a folder with no error', () => {
    const t = tmp();
    try {
      const dir = join(t, 'verify-4-dddd');
      mkdirSync(dir);
      writeFileSync(join(dir, 'f'), 'x');
      const calls: string[] = [];
      dropCheckout(cmd => {
        calls.push(cmd);
        if (cmd.includes('worktree remove')) throw new Error(`fatal: '${dir}' is not a working tree`);
        return cmd.includes('worktree list') ? `worktree /r\n` : '';
      }, dir);
      expect(existsSync(dir)).toBe(false);
      expect(calls.some(c => c.includes('worktree remove'))).toBe(false);
      expect(calls).toContain('git worktree prune');
    } finally {
      rmSync(t, {recursive: true, force: true});
    }
  });
});
