import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {mergeConfig} from '../config';
import type {AgentRunner, CommandRunner} from '../ports';
import {githubTracker} from '../tracker';
import {capturing} from '../ports';
import {contract} from './contract';
import {critique} from './critique';
import {evalCommand} from './eval';
import {fakeContext} from './fake-context.test';
import {linkBlockersCommand} from './link-blockers';
import {contextFor} from './main';
import {openBacklog} from './open-backlog';
import {pipeline} from './pipeline';
import {skills} from './skills';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const pluginRoot = join(import.meta.dir, '..', '..', '..');

function project(files: Record<string, string> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-wiring-')));
  dirs.push(root);
  mkdirSync(join(root, '.forger'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), {recursive: true});
    writeFileSync(join(root, name), content);
  }
  return root;
}

const done = {exitCode: 0, signal: null, output: '', timedOut: false};

describe('contract checks a result against the files in the repository', () => {
  async function check(slot: string, result: unknown, files: Record<string, string>) {
    const root = project({...files, 'r.json': JSON.stringify(result)});
    const fake = fakeContext({
      values: {slot, file: join(root, 'r.json'), json: true, issue: '3'},
      projectRoot: root,
      pluginRoot,
      config: mergeConfig({}),
      run: () => () => 'GLOSSARY.md\n',
      tracker: () => ({facts: () => ({labels: [], body: '## Acceptance\n\n- [ ] it works\n'})}),
    });
    await contract.run(fake.ctx);
    return JSON.parse(fake.out[0]!) as {ok: boolean; problems: string[]};
  }

  test('a glossary term must appear in its file', async () => {
    const result = await check('glossary', [{term: 'Slot', file: 'GLOSSARY.md'}], {'GLOSSARY.md': 'Nothing here'});
    expect(result.problems.join()).toContain('does not appear in GLOSSARY.md');
  });

  test('a wireframe file must exist', async () => {
    const result = await check('design', {html: 'w.html', png: 'w.png'}, {'w.html': 'x'});
    expect(result.problems.join()).toContain('w.png does not exist');
    expect(result.problems.join()).not.toContain('w.html does not exist');
  });

  test('a written test must be a test file', async () => {
    const result = await check('test_first', [{file: 'GLOSSARY.md', name: 'x', criterion: 'c1'}], {});
    expect(result.problems.join()).toContain('GLOSSARY.md is not a test file');
  });

  test('a verdict file reference must resolve', async () => {
    const result = await check('verify', [{criterion: 'c1', verdict: 'not_met', evidence: [{kind: 'file', ref: 'missing.ts:1'}]}], {});
    expect(result.problems.join()).toContain('no evidence reference resolves');
  });
});

describe('critique text', () => {
  async function run(answer: unknown, onBase = '') {
    const root = project({'.forger/ui.json': JSON.stringify({paths: ['src/ui/**'], start: 'bun dev'})});
    const runner: CommandRunner = cmd => {
      if (cmd.startsWith('gh pr diff')) return 'src/ui/App.tsx';
      if (cmd.startsWith('gh pr view')) return JSON.stringify({headRefOid: 'abc1234', baseRefOid: 'def5678', baseRefName: 'main', closingIssuesReferences: [{number: 4}]});
      if (cmd.startsWith('gh issue view')) return JSON.stringify({body: 'the ticket', labels: []});
      if (cmd.startsWith('git worktree add')) {
        const dir = /--detach '([^']+)'/.exec(cmd)?.[1] as string;
        mkdirSync(join(dir, 'docs/screenshots'), {recursive: true});
        writeFileSync(join(dir, 'docs/plan-a.md'), '## Brief, verbatim\n\nA playful demo.\n');
        writeFileSync(join(dir, 'docs/screenshots/home.png'), 'x');
        return '';
      }
      if (cmd.includes("ls-files 'docs/plan*.md'")) return 'docs/plan-a.md';
      if (cmd.includes("ls-files 'docs/screenshots/'")) return 'docs/screenshots/home.png';
      if (cmd.includes('ls-tree') || cmd.includes('diff --name-only')) return onBase;
      return '';
    };
    const agent: AgentRunner = {
      async run(o) {
        writeFileSync(/write your result to (\S+) as JSON/.exec(o.prompt)?.[1] as string, JSON.stringify(answer));
        return done;
      },
    };
    const fake = fakeContext({values: {pr: '5'}, projectRoot: root, pluginRoot, config: mergeConfig({}), run: () => runner, tracker: () => githubTracker(runner, capturing(runner)), deps: {agent}});
    await critique.run(fake.ctx);
    return fake;
  }

  test('a finding under the threshold is reported and not filed', async () => {
    const fake = await run({dimensions: [], findings: [{severity: 'low', dimension: 'feel', title: 'Soften the step', body: 'b', evidence: 'docs/screenshots/home.png'}]});
    expect(fake.out.join('')).toContain('reported (low, feel): Soften the step');
    expect(fake.out.join('')).not.toContain('filed ');
  });

  test('a comparison says which version is closer on each dimension', async () => {
    const dimensions = ['feel', 'readability', 'feedback', 'fidelity'].map(name => ({name, closer: 'neither', reason: 'alike'}));
    const fake = await run({dimensions, findings: []}, 'docs/screenshots/home.png');
    expect(fake.out.join('')).toContain('feel: neither version is closer - alike');
  });

  test('an answer that breaks the contract is listed and exits 1', async () => {
    const fake = await run({dimensions: []});
    expect(fake.out.join('')).toContain('broke its contract twice');
    expect(fake.codes).toEqual([1]);
  });
});

describe('eval gives the skill the files of a case', () => {
  test('without the answers', async () => {
    const plugin = project({'evals/review/one/case.json': '{}', 'evals/review/one/input.md': 'diff', 'evals/review/one/captures/full.png': 'image'});
    let seen: string[] = [];
    const agent: AgentRunner = {
      async run(o) {
        seen = (readdirSync(o.cwd as string, {recursive: true}) as string[]).sort();
        return done;
      },
    };
    const fake = fakeContext({values: {slot: 'review', skill: 'my-skill'}, projectRoot: project(), pluginRoot: plugin, config: mergeConfig({}), deps: {agent}});
    await evalCommand.run(fake.ctx);
    expect(seen).toEqual(['captures', 'captures/full.png']);
  });
});

describe('eval text', () => {
  test('names each property a result missed', async () => {
    const plugin = project({'evals/review/one/case.json': JSON.stringify({properties: [{kind: 'text', terms: ['slice']}]}), 'evals/review/one/input.md': 'diff'});
    const agent: AgentRunner = {
      async run(o) {
        writeFileSync(/write your result to (\S+) as/.exec(o.prompt)?.[1] as string, '[]');
        return done;
      },
    };
    const fake = fakeContext({values: {slot: 'review', skill: 'my-skill'}, projectRoot: project(), pluginRoot: plugin, config: mergeConfig({}), deps: {agent}});
    await evalCommand.run(fake.ctx);
    expect(fake.out.join('')).toContain('missed: mentions slice');
  });
});

describe('link-blockers text', () => {
  test('names what was linked, already linked and missing', async () => {
    const issues: Record<number, unknown> = {7: {ref: '7', body: '## Blocked by\n\n- #8\n- #9\n- #10\n', native: [9]}, 8: {ref: '8', body: '', native: []}};
    const fake = fakeContext({values: {issue: '7'}, tracker: () => ({links: (n: number) => issues[n] ?? null, apply: () => ''})});
    await linkBlockersCommand.run(fake.ctx);
    expect(fake.out).toEqual(['#7: linked #8; already linked #9; missing #10']);
  });
});

describe('skills --presets', () => {
  test('lists each preset whose skill collection is installed', async () => {
    const dir = join(pluginRoot, 'flavours');
    const installed = readdirSync(dir).flatMap(f => readFileSync(join(dir, f), 'utf-8').match(/[a-z0-9-]+:[a-z0-9-]+/g) ?? []);
    const fake = fakeContext({values: {presets: true}, projectRoot: project(), pluginRoot, config: mergeConfig({}), installedSkills: () => installed, collectionRoots: () => []});
    await skills.run(fake.ctx);
    expect(fake.out.join('')).toMatch(/^[a-z-]+: /);
  });
});

describe('pipeline with installed packs', () => {
  test('resolves with the packs the lock names', async () => {
    const lock = JSON.stringify({packs: [{id: 'base', version: '1.0.0', files: []}]});
    const fake = fakeContext({values: {json: true}, projectRoot: project({'.forger/forger.lock.json': lock}), pluginRoot, config: mergeConfig({}), installedSkills: () => [], collectionRoots: () => []});
    await pipeline.run(fake.ctx);
    expect(JSON.parse(fake.out[0]!).problems).toEqual([]);
  });
});

describe('the Jira backlog failures', () => {
  const config = mergeConfig({tracker: {kind: 'jira', jira: {site: 'https://x.atlassian.net', project: 'AB'}}});
  const noTracker = (): never => {
    throw new Error('no tracker needed');
  };

  test('no answer is raised as an unreachable tracker', () => {
    const run: CommandRunner = () => {
      throw new Error('no route');
    };
    expect(() => openBacklog(project(), config, run, noTracker).next()).toThrow('no route');
  });

  test('a 429 is raised as a rate limit', () => {
    expect(() => openBacklog(project(), config, () => '{}\n429', noTracker).next()).toThrow('Jira answered 429');
  });
});

describe('the GitHub backlog links a dependency written in prose', () => {
  test('through the tracker, and logs each link', () => {
    const issue = {number: 4, state: 'OPEN', body: '## Blocked by\n\n- #3\n', labels: {nodes: [{name: 'ready-for-agent'}]}, timelineItems: {nodes: []}, blockedBy: {nodes: []}};
    const response = JSON.stringify([{data: {repository: {issues: {nodes: [issue]}}}}]);
    const logged: string[] = [];
    const error = console.error;
    console.error = (line: string) => void logged.push(line);
    try {
      const tracker = () => ({links: (n: number) => ({ref: String(n), body: n === 4 ? issue.body : '', native: []}), apply: () => ''});
      openBacklog(project(), mergeConfig({tracker: {kind: 'github'}}), () => response, tracker as never).next();
    } finally {
      console.error = error;
    }
    expect(logged.join('\n')).toContain('linked #3 as blocked-by of #4');
  });
});

describe('the command context', () => {
  function context(root: string) {
    return contextFor({values: {} as never, positionals: [], deps: {run: () => ''}, pluginRoot, installedSkills: () => [], collectionRoots: () => []}, root);
  }

  const LOCAL = {'.forger/backlog.json': '{"features":{}}'};

  test('a loop whose state lives on a branch builds a runner that holds a lease', () => {
    const root = project({...LOCAL, '.forger/workloop.config.json': JSON.stringify({tracker: {kind: 'local'}, state: {home: 'branch'}})});
    const runner = context(root).runner as unknown as {leaseSettings: {self: string; ttlSeconds: number}};
    expect(runner.leaseSettings.self.split(':')[1]).toBe(String(process.pid));
  });

  test('prints errors, lists each command and moves to another repository', () => {
    const ctx = context(project());
    const other = project();
    const seen: string[] = [];
    const error = console.error;
    console.error = (line: string) => void seen.push(line);
    try {
      ctx.err('a line');
    } finally {
      console.error = error;
    }
    expect(seen).toEqual(['a line']);
    expect(ctx.commandHelp().status).toContain('status');
    expect(ctx.at(other).projectRoot).toBe(other);
  });

  test('the runner resolves a plan, names its worker commands and keeps paths out of the status issue', () => {
    const root = project({...LOCAL, '.forger/workloop.config.json': JSON.stringify({tracker: {kind: 'github'}})});
    const commands: string[] = [];
    const ctx = contextFor({values: {} as never, positionals: [], deps: {run: cmd => (commands.push(cmd), cmd.startsWith('gh issue list') ? '[]' : 'https://example.test/issues/1\n')}, pluginRoot, installedSkills: () => [], collectionRoots: () => []}, root);
    const runner = ctx.runner as unknown as {
      iteration: {resolvePlan(ticket: string | null): unknown; workerCommands(root: string): string};
      store: {tracker: {writeStatus(text: string): void}};
      status: {deps: {supervised(): boolean}};
    };
    expect(runner.iteration.resolvePlan(null)).not.toBeNull();
    expect(['engine', 'other']).toContain(runner.iteration.workerCommands(root));
    runner.store.tracker.writeStatus(`stopped in ${root}/src`);
    expect(commands.join('\n')).toContain('stopped in');
    expect(commands.join('\n')).not.toContain(root);
    expect(runner.status.deps.supervised()).toBe(false);
  });
});
