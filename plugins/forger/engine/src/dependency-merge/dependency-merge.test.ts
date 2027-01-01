import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join, resolve} from 'path';

import {checkDependencyMerge} from '../checks';
import {runSetup, runUpgrade} from '../packs';
import {DEPENDENCY_MERGE_PATH, dependencyMergeFile, listedWorkflows, pullRequestWorkflows} from './dependency-merge';

const PLUGIN_ROOT = resolve(import.meta.dir, '../../..');
const REPO = resolve(import.meta.dir, '../../../../..');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

const CI = 'name: CI\non:\n  pull_request:\n  push:\n    branches: [main]\njobs: {}\n';
const LINT = 'name: Lint\non: [pull_request]\njobs: {}\n';
const NIGHTLY = 'name: Nightly\non:\n  schedule:\n    - cron: "0 3 * * *"\njobs: {}\n';
const TARGET = 'name: Target\non:\n  pull_request_target:\njobs: {}\n';
const UNNAMED = 'on: pull_request\njobs: {}\n';
const DEPENDABOT = 'version: 2\nupdates: []\n';

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'forger-depmerge-'));
  dirs.push(root);
  for (const [name, body] of Object.entries({'.github/dependabot.yml': DEPENDABOT, ...files})) {
    mkdirSync(dirname(join(root, name)), {recursive: true});
    writeFileSync(join(root, name), body);
  }
  return root;
}

const workflow = (root: string) => readFileSync(join(root, DEPENDENCY_MERGE_PATH), 'utf-8');

function setup(root: string): void {
  runSetup(root, PLUGIN_ROOT, {packs: ['base', 'safety'], baseBranch: 'trunk'});
}

function runLines(yaml: string): string {
  const out: string[] = [];
  let inRun = false;
  for (const l of yaml.split('\n')) {
    if (/^\s+run:/.test(l)) {
      inRun = true;
      out.push(l);
    } else if (inRun && /^ {10,}\S/.test(l)) out.push(l);
    else inRun = false;
  }
  return out.join('\n');
}

describe('the dependency merge workflow', () => {
  test('setup writes a dependency merge workflow listing every pull-request workflow by name', () => {
    const root = project({'.github/workflows/ci.yml': CI, '.github/workflows/lint.yml': LINT, '.github/workflows/nightly.yml': NIGHTLY, '.github/workflows/target.yml': TARGET, '.github/workflows/unnamed.yml': UNNAMED});
    expect(pullRequestWorkflows(root)).toEqual(['.github/workflows/unnamed.yml', 'CI', 'Lint']);
    setup(root);
    expect(listedWorkflows(workflow(root))).toEqual(['.github/workflows/unnamed.yml', 'CI', 'Lint']);
    expect(workflow(root)).toMatch(/^ {4}types: \[completed\]$/m);
  });

  test('setup writes nothing for a tracker that is not GitHub, or with no pull-request workflow', () => {
    const local = project({'.github/workflows/ci.yml': CI});
    runSetup(local, PLUGIN_ROOT, {packs: ['base', 'safety'], trackerKind: 'local'});
    expect(dependencyMergeFile(local)).toBeNull();
    const none = project({'.github/workflows/nightly.yml': NIGHTLY});
    setup(none);
    expect(() => workflow(none)).toThrow();
  });

  test('the generated workflow reads the base branch from the config and merges only a green bot pull request from this repository', () => {
    const root = project({'.github/workflows/ci.yml': CI, 'renovate.json': '{}'});
    setup(root);
    const yaml = workflow(root);
    const run = runLines(yaml);
    expect(yaml).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(yaml).toContain("github.event.workflow_run.event == 'pull_request'");
    expect(yaml).toContain('github.event.workflow_run.head_repository.full_name == github.repository');
    expect(yaml).toContain('contains(fromJSON(\'["dependabot[bot]","renovate[bot]"]\'), github.event.workflow_run.actor.login)');
    expect(yaml).toContain('CONFIG_PATH: .forger/workloop.config.json');
    expect(run).toContain('contents/$CONFIG_PATH?ref=$default_branch');
    expect(run).toContain('.base_branch');
    expect(run).toContain('select(.state == "open")');
    expect(run).toMatch(/jq 'length'\)" -eq 1 \]/);
    expect(run).toContain('index($author) != null');
    expect(run).toContain('.head.repo.full_name == $repo');
    expect(run).toContain('.base.ref == $base');
    expect(run).toContain('.head.sha == $sha');
    expect(run).toContain('.status != "completed"');
    expect(run).toContain('.conclusion != "success" and .conclusion != "skipped" and .conclusion != "neutral"');
    expect(run).toContain('.context != "forger/verify" and .state != "success"');
    const green = run.indexOf('statuses not green');
    const post = run.indexOf('state=success -f context=forger/verify');
    const merge = run.indexOf('--squash --delete-branch --match-head-commit "$HEAD_SHA"');
    expect(post).toBeGreaterThan(green);
    expect(merge).toBeGreaterThan(post);
    expect(run).toContain('Dependency update merged on green CI');
    expect(run).not.toContain('--auto');
  });

  test('a project with only Dependabot lists only its account', () => {
    const root = project({'.github/workflows/ci.yml': CI});
    setup(root);
    expect(workflow(root)).toContain('fromJSON(\'["dependabot[bot]"]\')');
    expect(workflow(root)).not.toContain('renovate');
  });

  test('the generated workflow keeps least permissions, event values in env, a concurrency group, and never checks out the pull request', () => {
    const root = project({'.github/workflows/ci.yml': CI});
    setup(root);
    const yaml = workflow(root);
    const lines = yaml.split('\n');
    expect(yaml).toMatch(/^permissions:\n {2}contents: read\n/m);
    const grants = lines.filter(l => /^\s+(contents|actions|checks|deployments|id-token|issues|packages|pages|pull-requests|statuses):\s/.test(l)).map(l => l.trim());
    expect(grants).toEqual(['contents: read', 'contents: write', 'pull-requests: write', 'statuses: write']);
    expect(yaml.match(/^ {4}permissions:\n {6}contents: write\n {6}pull-requests: write\n {6}statuses: write\n/gm)).toHaveLength(1);
    expect(yaml).toMatch(/^concurrency:\n {2}group: dependency-merge-\$\{\{ github\.event\.workflow_run\.head_sha \}\}\n/m);
    expect(yaml).toMatch(/HEAD_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
    expect(runLines(yaml)).not.toContain('${{');
    expect(yaml).not.toContain('actions/checkout');
    expect(yaml).not.toContain('pull_request_target');
    expect(yaml).not.toMatch(/^\s*-?\s*uses:/m);
  });

  test('a behind dependency pull request is asked to rebase, not failed', () => {
    const root = project({'.github/workflows/ci.yml': CI});
    setup(root);
    const run = runLines(workflow(root));
    const behind = run.indexOf('= "behind" ]');
    const post = run.indexOf('state=success -f context=forger/verify');
    expect(behind).toBeGreaterThan(run.indexOf('statuses not green'));
    expect(behind).toBeLessThan(post);
    expect(run.slice(behind, post)).toContain('gh pr comment "$oldest" --body "@dependabot rebase"');
    expect(run.slice(behind, post)).toContain('exit 0');
  });

  test('one run asks at most one pull request to rebase', () => {
    const root = project({'.github/workflows/ci.yml': CI});
    setup(root);
    const run = runLines(workflow(root));
    expect(run).toContain('pulls?state=open&base=$base&sort=created&direction=asc');
    expect(run).toContain('oldest=$n; break');
    expect(run.match(/@dependabot rebase/g)).toHaveLength(1);
  });

  test('forger own repository holds the generated file', () => {
    expect(readFileSync(join(REPO, DEPENDENCY_MERGE_PATH), 'utf-8')).toBe(dependencyMergeFile(REPO) as string);
  });
});

describe('check safety on the dependency merge workflow', () => {
  test('check safety fails when a bot-configured project has no dependency merge workflow or it misses a pull-request workflow', () => {
    const root = project({'.github/workflows/ci.yml': CI});
    expect(checkDependencyMerge(root).map(f => f.opinion)).toEqual(['safety.dependency-merge']);
    expect(checkDependencyMerge(root)[0]?.detail).toContain(DEPENDENCY_MERGE_PATH);

    setup(root);
    expect(checkDependencyMerge(root)).toEqual([]);

    writeFileSync(join(root, '.github/workflows/lint.yml'), LINT);
    const missing = checkDependencyMerge(root);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.detail).toContain('"Lint"');
  });

  test('check safety passes without a bot, without a pull-request workflow, and off GitHub', () => {
    const noBot = project({'.github/workflows/ci.yml': CI});
    rmSync(join(noBot, '.github/dependabot.yml'));
    expect(checkDependencyMerge(noBot)).toEqual([]);
    expect(checkDependencyMerge(project({'.github/workflows/nightly.yml': NIGHTLY}))).toEqual([]);
    const local = project({'.github/workflows/ci.yml': CI});
    runSetup(local, PLUGIN_ROOT, {packs: ['base'], trackerKind: 'local'});
    expect(checkDependencyMerge(local)).toEqual([]);
  });
});

describe('setup --upgrade on the dependency merge workflow', () => {
  test('setup --upgrade regenerates the workflow when a pull-request workflow is added', () => {
    const root = project({'.github/workflows/ci.yml': CI});
    setup(root);
    writeFileSync(join(root, '.github/workflows/lint.yml'), LINT);
    const result = runUpgrade(root, PLUGIN_ROOT);
    expect(result.files.find(f => f.path === DEPENDENCY_MERGE_PATH)?.action).toBe('take-upstream');
    expect(listedWorkflows(workflow(root))).toEqual(['CI', 'Lint']);
    expect(checkDependencyMerge(root)).toEqual([]);
    expect(runUpgrade(root, PLUGIN_ROOT).files.find(f => f.path === DEPENDENCY_MERGE_PATH)?.action).toBe('unchanged');
  });

  test('setup --upgrade keeps a workflow the project refined and writes the generated one beside it', () => {
    const root = project({'.github/workflows/ci.yml': CI});
    setup(root);
    const mine = `${workflow(root)}# mine\n`;
    writeFileSync(join(root, DEPENDENCY_MERGE_PATH), mine);
    writeFileSync(join(root, '.github/workflows/lint.yml'), LINT);
    const result = runUpgrade(root, PLUGIN_ROOT);
    expect(result.files.find(f => f.path === DEPENDENCY_MERGE_PATH)?.action).toBe('conflict');
    expect(workflow(root)).toBe(mine);
    expect(readFileSync(join(root, `${DEPENDENCY_MERGE_PATH}.upstream`), 'utf-8')).toContain('"Lint"');
  });
});

describe('files that cannot be parsed', () => {
  test('a broken workflow is not waited for and a broken merge file lists nothing', () => {
    expect(pullRequestWorkflows(project({'.github/workflows/bad.yml': 'on: [unclosed'}))).toEqual([]);
    expect(listedWorkflows('on: [unclosed')).toEqual([]);
  });

  test('a config that cannot be read writes no merge file', () => {
    expect(dependencyMergeFile(project({'.forger/workloop.config.json': 'not json'}))).toBeNull();
  });
});
