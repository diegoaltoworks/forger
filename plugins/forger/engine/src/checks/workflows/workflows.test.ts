import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join} from 'path';

import {buildReport} from '../checks';
import {parseCiBaseline} from './baseline';
import {parseCiConfig} from './config';
import {readWorkflow} from './reader';
import {runCiCheck, updateCiBaseline, writeCiBaseline} from './run';
import {fileSites, workflowSites} from './versions';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, {recursive: true, force: true});
});

/** A project on disk; `base` is what the merge-base holds of the ci baseline. */
function project(files: Record<string, string>, base = '') {
  const root = mkdtempSync(join(tmpdir(), 'ci-check-'));
  roots.push(root);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), {recursive: true});
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  const run = (command: string) => {
    if (command === 'git ls-files') return Object.keys(files).join('\n');
    if (command.startsWith('git show')) return base;
    if (command.startsWith('git merge-base')) return 'abc';
    return '';
  };
  return {root, run, write, check: () => runCiCheck(root, run)};
}

const WORKFLOW = '.github/workflows/ci.yml';
const workflow = (steps: string) => `on: [pull_request]\njobs:\n  gates:\n    runs-on: ubuntu-latest\n    steps:\n${steps}`;
const node = (version: string) => `      - uses: actions/setup-node@v4\n        with:\n          node-version: ${version}\n`;
const cache = (key: string, extra = '') => `      - uses: actions/cache@v4\n        with:\n          path: node_modules\n          key: ${key}\n${extra}`;
const LOCK_KEY = "${{ runner.os }}-${{ hashFiles('**/package-lock.json') }}";

describe('check ci', () => {
  test('runtime versions that disagree are a finding, and one version named everywhere is none', () => {
    const same = project({'.nvmrc': 'v20.11.1\n', [WORKFLOW]: workflow(node('20.11.1')), Dockerfile: 'FROM node:20.11.1-alpine\n', 'scripts/install.sh': 'NODE_VERSION=20.11.1\n'});
    expect(same.check()).toEqual({findings: [], warnings: [], gaps: [], unmeasured: []});

    const differs = project({'.nvmrc': '20.11.1\n', [WORKFLOW]: workflow(node('18')), Dockerfile: 'FROM node:latest\n', 'scripts/install.sh': '# nvm install 16\nnvm install 22\n'});
    const found = differs.check().warnings;
    expect(found.map(f => [f.file, f.line, f.opinion])).toEqual([
      ['Dockerfile', 1, 'ci.one-runtime-version'],
      ['scripts/install.sh', 2, 'ci.one-runtime-version'],
      [WORKFLOW, 8, 'ci.one-runtime-version'],
    ]);
    expect(found[0]?.detail).toContain('floating tag "latest"');
    expect(found[2]?.detail).toContain('node 18 here, but .nvmrc names 20.11.1');
  });

  test('a cache key with only the lockfile hash and no restore prefix is a finding', () => {
    const found = project({[WORKFLOW]: workflow(cache(LOCK_KEY))}).check().warnings;
    expect(found.map(f => [f.line, f.opinion])).toEqual([[9, 'ci.cache-refreshes']]);

    for (const steps of [
      cache(LOCK_KEY, '          restore-keys: ${{ runner.os }}-\n'),
      cache(`${LOCK_KEY}-\${{ github.sha }}`),
      cache("v1-${{ hashFiles('src/**') }}"),
      cache('fixed'),
    ]) {
      expect(project({[WORKFLOW]: workflow(steps)}).check().warnings).toEqual([]);
    }
  });

  test('a provider the check cannot read is unmeasured, not passed', () => {
    const cases: Record<string, string>[] = [
      {'.circleci/config.yml': 'version: 2.1\n'},
      {'.forger/ci.json': '{"provider": "circleci"}', [WORKFLOW]: workflow(cache(LOCK_KEY))},
      {'.forger/ci.json': '{"provider": "github-actions"}'},
      {[WORKFLOW]: 'jobs: [unclosed\n'},
      {},
    ];
    for (const files of cases) {
      const out = project(files).check();
      expect(out.warnings).toEqual([]);
      const report = buildReport([{check: 'ci', ...out}], []);
      expect(report.results[0]?.status).toBe('unmeasured');
    }
  });

  test('a repository with a baseline reports only a new finding', () => {
    const p = project({'.forger/ci.json': '{}', [WORKFLOW]: workflow(cache(LOCK_KEY))});
    expect(p.check().findings).toEqual([]);
    expect(writeCiBaseline(p.root, p.run)).toBe(1);
    expect(p.check().findings).toEqual([]);
    expect(p.check().warnings).toHaveLength(1);
    expect(() => writeCiBaseline(p.root, p.run)).toThrow('already exists');

    p.write(WORKFLOW, workflow(cache(LOCK_KEY) + node('lts/*')));
    expect(p.check().findings.map(f => f.opinion)).toEqual(['ci.one-runtime-version']);

    p.write(WORKFLOW, workflow(node('20')));
    expect(updateCiBaseline(p.root, p.run)).toBe(1);
    expect(parseCiBaseline(readFileSync(join(p.root, '.forger/ci-baseline.json'), 'utf-8')).entries).toEqual([]);
  });

  test('a baseline that grows on the branch fails', () => {
    const entry = {rule: 'ci.cache-refreshes', path: WORKFLOW, key: LOCK_KEY};
    const p = project({[WORKFLOW]: workflow(cache(LOCK_KEY)), '.forger/ci-baseline.json': JSON.stringify({entries: [entry]})}, '{"entries": []}');
    expect(p.check().findings.map(f => f.file)).toEqual(['.forger/ci-baseline.json']);
  });

  test('an update drops nothing when the workflows cannot be read', () => {
    const p = project({'.circleci/config.yml': '', '.forger/ci-baseline.json': '{"entries": []}'});
    expect(() => updateCiBaseline(p.root, p.run)).toThrow('could not be read');
  });
});

describe('reading', () => {
  test('a workflow keeps its events and a version its trailing zero', () => {
    const text = `on:\n  push:\n  pull_request:\nenv:\n  BUN: 1.3.0\n  RUBY_VERSION: 3.10\njobs:\n  a:\n    container: {image: "python:3.12-slim"}\n    steps:\n      - uses: actions/setup-python@v5\n        with: {python-version: 3.10}\n      - uses: oven-sh/setup-bun@v2\n        with:\n          bun-version: \${{ env.BUN }}\n      - uses: actions/setup-go@v5\n        with:\n          go-version: \${{ matrix.go }}\n      - uses: ruby/setup-ruby@v1\n        with:\n          ruby-version: \${{ env.RUBY_VERSION }}\n      - run: |\n          curl -fsSL https://bun.sh/install | bash\n`;
    const read = readWorkflow(WORKFLOW, text);
    expect(read?.events).toEqual(['push', 'pull_request']);
    expect(read && workflowSites(read, text).map(s => `${s.runtime}@${s.version}:${s.line}`)).toEqual(['python@3.12:9', 'python@3.10:12', 'bun@1.3.0:15', 'ruby@3.10:21', 'bun@latest:23']);
  });

  test('a Dockerfile resolves its arguments and skips stages and digests', () => {
    const text = 'ARG NODE=20.1\nFROM node:${NODE} AS build\nFROM build\nFROM oven/bun@sha256:abc\nFROM golang\nFROM ruby:alpine\nFROM python:${UNSET}\nFROM debian:12\n';
    expect(fileSites('app.Dockerfile', text).map(s => `${s.runtime}@${s.version}:${s.floating}`)).toEqual(['node@20.1:false', 'go@latest:true', 'ruby@alpine:true']);
  });

  test('.tool-versions and the other install commands name versions', () => {
    expect(fileSites('.tool-versions', 'nodejs 20.1.0\nterraform 1\n').map(s => s.version)).toEqual(['20.1.0']);
    const script = 'curl x | bash -s "bun-v1.2.0"\ncurl https://bun.sh/install | bash -s "bun-v1.2.0"\nsetup_20.x\npyenv install -s 3.12.1\nnvm use --lts\n';
    expect(fileSites('setup.sh', script).map(s => `${s.runtime}@${s.version}`)).toEqual(['bun@1.2.0', 'node@20', 'python@3.12.1', 'node@lts']);
    expect(fileSites('README.md', 'nvm install 1')).toEqual([]);
  });

  test('a config or baseline of the wrong shape is refused', () => {
    expect(parseCiConfig('{"ignore": ["a/**"]}')).toEqual({provider: 'auto', ignore: ['a/**']});
    for (const bad of ['{', '[]', '{"x": 1}', '{"provider": ""}', '{"ignore": "a"}']) expect(() => parseCiConfig(bad)).toThrow('.forger/ci.json');
    for (const bad of ['{', 'null', '{"entries": [{"rule": "other"}]}']) expect(() => parseCiBaseline(bad)).toThrow('.forger/ci-baseline.json');
  });
});
