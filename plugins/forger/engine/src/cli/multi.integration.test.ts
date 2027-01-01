import {describe, expect, spyOn, test} from 'bun:test';
import {resolve} from 'path';

import {run} from './loop';
import {spawnEngine} from './multi';
import {project, removeProjects, verifyContext} from './verify-fake.test';

describe('the real processes behind the loop commands', () => {
  test('a command of this engine runs in the repository and answers', () => {
    const out = spawnEngine(resolve(import.meta.dir, '../../..'))(import.meta.dir, ['--help']);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain('forger');
  });

  test('run starts itself again with the same arguments, marked so it restarts only once', async () => {
    const root = project({allow_unguarded: true});
    const git = (cmd: string): string => (cmd.startsWith('git rev-list') ? '1' : cmd.startsWith('git branch') ? 'main' : cmd.startsWith('git diff') ? 'plugin/a.ts' : '');
    const c = verifyContext({root, run: git, parts: {pluginRoot: `${root}/plugin`, positionals: ['run'], runner: {statusReport: () => ({runner: {alive: false}})}}});
    const argv = process.argv;
    const title = process.title;
    const log = spyOn(console, 'log').mockImplementation(() => {});
    process.argv = [argv[0]!, '-e', "process.exit(process.env.FORGER_RESTARTED === '1' ? 7 : 8)"];
    try {
      await run.run(c.ctx);
    } finally {
      process.argv = argv;
      process.title = title;
      log.mockRestore();
      removeProjects();
    }
    expect(c.codes).toEqual([7]);
  });
});
