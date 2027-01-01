import {describe, expect, test} from 'bun:test';

import {decideHalt, postable, type HaltDecision} from './halt-label';

describe('decideHalt', () => {
  test.each<[string, boolean, string | null, string | null, HaltDecision]>([
    ['nothing set', false, null, null, {halted: false}],
    ['label only, with a reason', true, 'bad CI', null, {halted: true, source: 'label', reason: 'bad CI'}],
    ['label only, no reason', true, null, null, {halted: true, source: 'label', reason: 'halted by the halted label'}],
    ['label only, blank reason', true, '  ', null, {halted: true, source: 'label', reason: 'halted by the halted label'}],
    ['file only', false, null, 'Halted: x\n', {halted: true, source: 'file', reason: 'Halted: x'}],
    ['empty file still halts', false, null, '', {halted: true, source: 'file', reason: 'HALT file'}],
    ['both', true, 'why', 'Halted: x', {halted: true, source: 'both', reason: 'why'}],
  ])('%s', (_name, label, labelReason, file, expected) => {
    expect(decideHalt({label, labelReason, file})).toEqual(expected);
  });
});

describe('postable', () => {
  const root = '/srv/me/work/repo';
  const home = '/srv/me';
  test('a path under the repository\'s root is posted relative to the root', () => {
    expect(postable(`fatal: '${root}/.forger/worktrees/a' exists; cwd ${root}`, root, home)).toBe("fatal: '.forger/worktrees/a' exists; cwd .");
  });
  test('a path under the home folder and outside the repository is posted with a tilde', () => {
    expect(postable(`cannot open ${home}/.cache/x and ${root}-other/y`, root, home)).toBe('cannot open ~/.cache/x and ~/work/repo-other/y');
  });
  test('a text with no path is posted unchanged', () => {
    expect(postable('Infrastructure error (worktree): boom', root, home)).toBe('Infrastructure error (worktree): boom');
  });
  test('a home folder of one name is replaced only where a path starts', () => {
    expect(postable('/root/.cache "/root" https://host.test/root /data/root/x', root, '/root')).toBe('~/.cache "~" https://host.test/root /data/root/x');
    expect(postable(JSON.stringify('a\n/root/b'), root, '/root')).toBe('"a\\n~/b"');
  });
  test('a folder named by the home path with dashes is posted with a tilde', () => {
    expect(postable('~/.tool/-srv-me-work x-srv-me -srv-mean', root, home)).toBe('~/.tool/~-work x-srv-me -srv-mean');
  });
});
