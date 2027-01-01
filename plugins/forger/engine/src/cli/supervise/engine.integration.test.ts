import {afterEach, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {hostname, tmpdir} from 'os';
import {join} from 'path';

import type {CliDeps} from '../command';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function heldLoop(engine: {pid: number; version: string}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-superengine-')));
  dirs.push(root);
  Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], {cwd: root});
  mkdirSync(join(root, '.forger', 'tmp'), {recursive: true});
  writeFileSync(join(root, '.forger', 'backlog.json'), JSON.stringify({features: {}}));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'local'}, paths: {halt: '.forger/HALT', events: '.forger/events.jsonl'}}));
  const now = new Date().toISOString();
  writeFileSync(join(root, '.forger', 'tmp', 'supervisor-lease.json'), JSON.stringify({holder: `${hostname()}:${process.pid}:ab12cd34`, host: hostname(), acquired_at: now, renewed_at: now, ttl_seconds: 900}));
  writeFileSync(join(root, '.forger', 'tmp', 'supervisor-engine.json'), JSON.stringify(engine));
  return root;
}

// The host's own scope would add its warning: the lease's holder is this process.
const NO_SCOPE: CliDeps = {service: () => ({exitCode: 1, stdout: '', stderr: ''})};

async function status(root: string): Promise<{anomalies: string[]}> {
  process.chdir(root);
  const lines: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
  try {
    await main(['status', '--json'], NO_SCOPE);
  } finally {
    log.mockRestore();
  }
  return JSON.parse(lines.join('\n')) as {anomalies: string[]};
}

test('status reports a supervisor whose engine differs from the checkout', async () => {
  const out = await status(heldLoop({pid: process.pid, version: 'abc0000'}));
  expect(out.anomalies).toHaveLength(1);
  expect(out.anomalies[0]).toContain('runs engine abc0000');
  expect(out.anomalies[0]).toContain('restart the supervisor');
});

test('status reports no anomaly for a supervisor on the checkout engine', async () => {
  const head = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD'], {cwd: import.meta.dir}).stdout.toString().trim();
  expect((await status(heldLoop({pid: process.pid, version: head}))).anomalies).toEqual([]);
});
