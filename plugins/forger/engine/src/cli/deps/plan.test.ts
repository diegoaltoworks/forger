import {afterEach, describe, expect, spyOn, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import type {CommandRunner} from '../../ports';
import {main} from '../main';

const dirs: string[] = [];
const startCwd = process.cwd();
afterEach(() => {
  process.chdir(startCwd);
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

function project(files: Record<string, unknown>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forger-deps-')));
  dirs.push(root);
  for (const [path, content] of Object.entries({'.forger/workloop.config.json': {}, ...files})) {
    mkdirSync(join(root, path, '..'), {recursive: true});
    writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
  }
  process.chdir(root);
  return root;
}

async function deps(argv: string[], run: CommandRunner): Promise<{out: string; err: string; code: number}> {
  const out: string[] = [];
  const err: string[] = [];
  const log = spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
  const error = spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')));
  try {
    await main(['deps', ...argv], {run});
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  return {out: out.join('\n'), err: err.join('\n'), code: Number(process.exitCode ?? 0)};
}

/** The shape `npm view <name> versions time dist-tags --json` answers with. */
const answer = (...versions: string[]): string =>
  JSON.stringify({
    versions: versions.length === 1 ? versions[0] : versions,
    time: Object.fromEntries(['created', 'modified', ...versions].map(v => [v, '2020-01-01T00:00:00.000Z'])),
    'dist-tags': {latest: versions.at(-1)},
  });

const registry =
  (recorded: Record<string, string>, asked: string[] = []): CommandRunner =>
  cmd => {
    const name = /^npm view '([^']+)' versions time dist-tags --json$/.exec(cmd)?.[1];
    if (name === undefined || !(name in recorded)) throw new Error(`npm error network request failed`);
    asked.push(name);
    return recorded[name] ?? '';
  };

describe('work deps --plan', () => {
  test('the plan covers the root package and every workspace package', async () => {
    project({
      'package.json': {workspaces: ['packages/*', 'apps/**'], devDependencies: {tool: '^1.0.0'}},
      'pnpm-workspace.yaml': "packages:\n  - 'extra'\n",
      'node_modules/tool/package.json': {version: '1.1.0'},
      'packages/a/package.json': {name: 'a', dependencies: {lib: '^1.0.0', b: '^1.0.0', alias: 'npm:real@^3.0.0'}},
      'packages/b/package.json': {name: 'b', dependencies: {a: 'workspace:*', forked: 'github:o/r'}},
      'extra/package.json': {optionalDependencies: {lone: '*'}, peerDependencies: {peer: '^1.0.0'}},
      'extra/node_modules/lone/package.json': {version: '0.9.0'},
    });
    const asked: string[] = [];
    const {out, code} = await deps(['--plan', '--json'], registry({tool: answer('1.1.0', '1.2.0'), lib: answer('1.0.0', '2.0.0'), real: answer('3.0.1'), lone: answer('1.0.0')}, asked));
    expect(code).toBe(0);
    const plan = JSON.parse(out);
    expect(asked.sort()).toEqual(['lib', 'lone', 'real', 'tool']);
    expect(plan.bumps).toEqual([
      {name: 'real', target: '3.0.1', in: [{dir: 'packages/a', version: '3.0.0'}]},
      {name: 'tool', target: '1.2.0', in: [{dir: '.', version: '1.1.0'}]},
    ]);
    expect(plan.majors.map((m: {name: string}) => m.name)).toEqual(['lib', 'lone']);
    expect(plan.not_measured.map((n: {what: string}) => n.what)).toEqual(['apps/**', 'forked in packages/b', 'advisories', 'other ecosystems', 'runtime pins', 'action pins', 'container base images']);
  });

  test('a repository with no package.json gets a plan that says dependencies are not measured', async () => {
    const root = project({});
    const before = readdirSync(root);
    const text = await deps(['--plan'], registry({}));
    expect(text.code).toBe(0);
    expect(text.out).toContain('Dependencies are not measured for this repository.');
    expect(JSON.parse((await deps(['--plan', '--json'], registry({}))).out).measured).toBe(false);
    expect(readdirSync(root)).toEqual(before);
  });

  test('deps --plan with a registry that cannot be reached exits non-zero and names the package', async () => {
    project({'package.json': {dependencies: {'@scope/lib': '^1.0.0'}}});
    const {out, err, code} = await deps(['--plan'], registry({}));
    expect(code).toBe(1);
    expect(err).toBe('deps: cannot read @scope/lib from the registry: npm error network request failed');
    expect(out).toBe('');
  });

  test('the text lists the bumps and what is held, and deps with no --plan is refused', async () => {
    project({'package.json': {dependencies: {lib: '1.0.0'}}});
    const {out} = await deps(['--plan'], registry({lib: answer('1.0.0', '1.0.1')}));
    expect(out).toContain('lib -> 1.0.1 (1.0.0 in .)');
    expect(out).toContain('Held: none');
    expect((await deps([], registry({}))).code).toBe(1);
  });
});
