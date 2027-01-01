import {describe, expect, spyOn, test} from 'bun:test';

import {slcrProvider} from '../adapters';
import type {CommandContext} from './command';
import {contextFor} from './main';

describe('the command context', () => {
  test('prints to the terminal, sets the exit code and hands out the real adapter factories', () => {
    const log = spyOn(console, 'log').mockImplementation(() => {});
    const error = spyOn(console, 'error').mockImplementation(() => {});
    const before = process.exitCode;
    const ctx = contextFor({values: {} as CommandContext['values'], positionals: [], deps: {}, pluginRoot: '/nowhere', installedSkills: () => [], collectionRoots: () => []});
    ctx.out('answer');
    ctx.err('refusal');
    ctx.setExitCode(2);
    const code = process.exitCode;
    process.exitCode = before ?? 0;
    expect(log.mock.calls).toEqual([['answer']]);
    expect(error.mock.calls).toEqual([['refusal']]);
    expect(code).toBe(2);
    expect(ctx.adapters.slcrProvider).toBe(slcrProvider);
    log.mockRestore();
    error.mockRestore();
  });
});
