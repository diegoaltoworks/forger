import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {execCapture} from '../adapters';
import {fakeContext} from './fake-context.test';
import {contextFor} from './main';
import {runLogged} from './run-logged';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'forger-process-')));
  dirs.push(d);
  return d;
}

describe('run-logged', () => {
  test('a run log that cannot be written is said, and the command keeps its exit code', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'blocker'), '');
    const fake = fakeContext({values: {file: join(dir, 'log.jsonl'), root: dir, 'run-log': join(dir, 'blocker', 'run.jsonl')}, positionals: ['run-logged', 'exit 3']});
    await runLogged.run(fake.ctx);
    expect(fake.err.join('')).toStartWith("run-logged: the run's command log was not written");
    expect(fake.codes).toEqual([3]);
  });
});

describe('a network git command past its limit', () => {
  test('is said on stderr even when the work log cannot be written', () => {
    const root = tmp();
    mkdirSync(join(root, '.forger'));
    writeFileSync(join(root, 'blocker'), '');
    writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, paths: {log: 'blocker/work.log'}, limits: {networkGitTimeoutSeconds: 1}}));
    Bun.spawnSync(['git', 'init', '-q'], {cwd: root});
    Bun.spawnSync(['git', 'remote', 'add', 'origin', 'ssh://example.invalid/r'], {cwd: root});
    const ctx = contextFor({values: {} as never, positionals: [], deps: {}, pluginRoot: root, installedSkills: () => [], collectionRoots: () => []}, root);
    const seen: string[] = [];
    const error = console.error;
    const ssh = process.env.GIT_SSH_COMMAND;
    console.error = (line: string) => void seen.push(line);
    process.env.GIT_SSH_COMMAND = 'sleep 30; true';
    try {
      expect(ctx.config.limits.networkGitTimeoutSeconds).toBe(1);
      expect(execCapture(root)('git fetch origin').exitCode).not.toBe(0);
    } finally {
      console.error = error;
      if (ssh === undefined) delete process.env.GIT_SSH_COMMAND;
      else process.env.GIT_SSH_COMMAND = ssh;
    }
    expect(seen.join('\n')).toContain('git fetch');
  }, 20_000);
});
