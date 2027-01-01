import {afterEach, describe, expect, test} from 'bun:test';
import {execSync} from 'child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {execRunner, localStateFor} from '../../adapters';
import {fileBacklog} from '../../backlog';
import {mergeConfig} from '../../config';
import type {AgentRunOptions} from '../../ports';
import {AutomationRunner} from '../runner';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const sh = (cwd: string, cmd: string): string => execSync(cmd, {cwd, encoding: 'utf-8', stdio: 'pipe'}).trim();

const backlogText = (done: string[]): string =>
  JSON.stringify({features: Object.fromEntries(['tk_a', 'tk_b', 'tk_c'].map(id => [id, {priority: id === 'tk_a' ? 'P0' : id === 'tk_b' ? 'P1' : 'P2', status: done.includes(id) ? 'completed' : 'not_started', depends_on: [], body: `## Knock-on\n\`docs/${id}.md\`\n`}]))});

function commit(cwd: string, file: string, text: string): void {
  writeFileSync(join(cwd, file), text);
  sh(cwd, `git add -A && git commit -qm change`);
}

/** A checkout and a second clone that merges behind its back. */
function repos() {
  const home = mkdtempSync(join(tmpdir(), 'forger-follow-'));
  dirs.push(home);
  sh(home, 'git init -q --bare -b main origin.git');
  const clone = (name: string): string => {
    sh(home, `git clone -q origin.git ${name} 2>&1`);
    const dir = join(home, name);
    sh(dir, 'git config user.email t@example.com && git config user.name t && git config commit.gpgsign false && git config core.hooksPath /dev/null');
    return dir;
  };
  const seed = clone('seed');
  mkdirSync(join(seed, '.forger'));
  commit(seed, '.gitignore', '.forger/*\n!.forger/backlog.json\n');
  commit(seed, '.forger/backlog.json', backlogText([]));
  sh(seed, 'git push -q origin HEAD:main');
  const root = clone('checkout');
  const merge = (done: string[]): void => {
    commit(seed, '.forger/backlog.json', backlogText(done));
    sh(seed, 'git push -q origin HEAD:main');
  };
  return {root, merge};
}

function runnerOn(root: string, parallelism: number, onRun: (ticket: string) => Promise<void> | void = () => {}) {
  const config = mergeConfig({parallelism, tracker: {kind: 'local'}, limits: {pauseBetweenIterations: 0, pauseAfterFailure: 0}});
  const calls: AgentRunOptions[] = [];
  const git = execRunner(root);
  const runner = new AutomationRunner(root, config, fileBacklog(join(root, config.paths.backlog), config), {
    stateStore: localStateFor(root, config),
    // No code host here: `gh` answers nothing.
    gitRunner: cmd => (cmd.startsWith('gh ') ? '' : git(cmd)),
    folderMap: {roots: ['src'], folders: []},
    agent: {run: async o => {
      calls.push(o);
      await onRun(o.env?.FORGER_TICKET ?? '');
      return {exitCode: 1, signal: null, output: '', timedOut: false};
    }},
    // A real pause, so a parallel loop's poll lets a slow worker's timer fire.
    sleep: () => new Promise(r => setTimeout(r, 1)),
  });
  const picked = (): string[] =>
    readFileSync(join(root, '.forger', 'events.jsonl'), 'utf-8')
      .split('\n')
      .filter(l => l !== '')
      .map(l => JSON.parse(l) as {event: string; ticket: string})
      .filter(e => e.event === 'picked')
      .map(e => e.ticket);
  return {runner, calls, picked};
}

describe('before a pick', () => {
  test('a parallel loop does not pick a ticket that is merged on the base branch', async () => {
    const {root, merge} = repos();
    merge(['tk_a']);
    const t = runnerOn(root, 2);
    await t.runner.run(1);
    expect(t.picked()).toEqual(['tk_b']);
  });

  test('a start beside a running worker looks at the base first', async () => {
    const {root, merge} = repos();
    const t = runnerOn(root, 2, async ticket => {
      if (ticket === 'tk_a') merge(['tk_a', 'tk_c']);
      else await new Promise(r => setTimeout(r, 500));
    });
    await t.runner.run(3);
    expect(t.picked().sort()).toEqual(['tk_a', 'tk_b', 'tk_b']);
  });

  test('a merge made outside the engine is seen before the next pick', async () => {
    const {root, merge} = repos();
    let runs = 0;
    const t = runnerOn(root, 1, () => {
      if (++runs === 1) merge(['tk_a']);
    });
    await t.runner.run(2);
    expect(t.picked()).toEqual(['tk_a', 'tk_b']);
    expect(sh(root, 'git rev-parse HEAD')).toBe(sh(root, 'git rev-parse origin/main'));
  });

  test('a checkout that cannot fast-forward is left unchanged and no merged ticket is picked', async () => {
    const {root, merge} = repos();
    merge(['tk_a']);
    const mine = `${backlogText([])}\n`;
    writeFileSync(join(root, '.forger', 'backlog.json'), mine);
    const head = sh(root, 'git rev-parse HEAD');
    const t = runnerOn(root, 1);
    await t.runner.run(1);
    expect(t.picked()).toEqual(['tk_b']);
    expect(sh(root, 'git rev-parse HEAD')).toBe(head);
    expect(readFileSync(join(root, '.forger', 'backlog.json'), 'utf-8')).toBe(mine);
    expect(readFileSync(join(root, '.forger', 'work.log'), 'utf-8')).toContain('was not brought up to origin/main');
  });
});
