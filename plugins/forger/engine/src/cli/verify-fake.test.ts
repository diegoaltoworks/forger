/** A command context for `verify`, `merge` and `recover` with a fake git, gh and agent. No tests of its own. */

import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {loadConfig} from '../config';
import {sealRecord, verdictsFolder, type VerdictRecord} from '../loop';
import {capturing, type AgentRunner, type CommandRunner} from '../ports';
import {githubTracker} from '../tracker';
import {fakeContext} from './fake-context.test';

const dirs: string[] = [];

export function removeProjects(): void {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
}

export function project(config: Record<string, unknown> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-verify-cli-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  writeFileSync(join(root, '.forger', 'workloop.config.json'), JSON.stringify({tracker: {kind: 'github'}, base_branch: 'main', ...config}));
  return root;
}

/** Keeps a verdict for pull request 5 where the engine does, sealed as the engine seals it. */
export function recordVerdict(root: string, change: Partial<VerdictRecord> = {}): void {
  const folder = verdictsFolder(root);
  dirs.push(folder);
  mkdirSync(folder, {recursive: true});
  const record = sealRecord({pr: 5, head: 'abc1234', base: 'main', ticket: 'issue-9', verifier: 'm', decision: 'pass', entries: [], problems: [], at: '2000-01-01T00:00:00Z', ...change});
  writeFileSync(join(folder, `pr-${record.pr}-${record.head}.json`), JSON.stringify(record));
}

/** Writes the verifier's copy log and answers with this verdict for each criterion. */
export const verifierSaying = (...verdicts: string[]): AgentRunner => ({
  async run(o) {
    writeFileSync(`${o.cwd}.commands.jsonl`, `${JSON.stringify({command: 'bun test', exit: 0, output: '(pass) a real test\n'})}\n`);
    const verdict = verdicts.map((v, i) => ({criterion: `c${i + 1}`, verdict: v, missing: v === 'met' ? undefined : 'no_test', evidence: [{kind: 'command', ref: 'bun test'}]}));
    return {exitCode: 0, signal: null, output: JSON.stringify({verdict}), timedOut: false};
  },
});

/** One open pull request 5 for issue 9, whose criteria are `body`; `answer` overrides what a command prints. */
export function fakeGh(body = '## Acceptance\n- [ ] first\n', answer: (cmd: string) => string | undefined = () => undefined): CommandRunner {
  let added = '';
  return cmd => {
    const own = answer(cmd);
    if (own !== undefined) return own;
    if (cmd.startsWith('gh pr view')) return JSON.stringify({number: 5, state: 'OPEN', headRefOid: 'abc1234', headRefName: 'feat/issue-9', body: '', baseRefName: 'main', statusCheckRollup: []});
    if (cmd.startsWith('gh issue view')) return body;
    if (cmd.startsWith('gh pr diff')) return '+the diff';
    if (cmd.startsWith('git worktree add')) added = /--detach '([^']+)'/.exec(cmd)?.[1] ?? '';
    if (cmd.startsWith('git worktree list')) return `worktree ${added}\n`;
    return '';
  };
}

export interface Fake {
  root?: string;
  run?: CommandRunner;
  values?: Record<string, unknown>;
  deps?: Record<string, unknown>;
  parts?: Record<string, unknown>;
}

export function verifyContext(fake: Fake = {}) {
  const root = fake.root ?? project();
  const run = fake.run ?? fakeGh();
  const events: string[] = [];
  const context = fakeContext({
    values: {pr: '5', timeout: '0', ...fake.values},
    projectRoot: root,
    pluginRoot: root,
    config: loadConfig(root),
    deps: {env: {}, agent: verifierSaying('met'), ...fake.deps},
    run: () => run,
    capture: () => capturing(run),
    tracker: () => githubTracker(run, capturing(run)),
    stateStore: {appendEvent: (line: string) => void events.push(line), readState: () => null, readEvents: () => events.join('')},
    adapters: {agentFor: () => verifierSaying('met'), execCapture: () => capturing(run), sandboxFor: () => ({}), slcrProvider: () => ({report: () => null, slice: () => null})},
    ...fake.parts,
  });
  return {...context, root, events};
}
