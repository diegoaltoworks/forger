import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join} from 'path';

const REPO = join(import.meta.dir, '../../../../..');
const yaml = readFileSync(join(REPO, '.github/workflows/dependency-merge.yml'), 'utf-8');
const lines = yaml.split('\n');

function runLines(): string[] {
  const run: string[] = [];
  let inRun = false;
  for (const l of lines) {
    if (/^\s+run:/.test(l)) {
      inRun = true;
      run.push(l);
    } else if (inRun && /^ {10,}\S/.test(l)) run.push(l);
    else inRun = false;
  }
  return run;
}

describe('the dependency merge workflow', () => {
  test('the dependency merge workflow runs after CI with least permissions and pinned actions', () => {
    expect(yaml).toMatch(/^on:\n {2}workflow_run:[^\n]*\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n/m);
    expect(yaml).toMatch(/^permissions:\n {2}contents: read\n/m);
    const grants = lines.filter(l => /^\s+(contents|actions|checks|deployments|id-token|issues|packages|pages|pull-requests|statuses):\s/.test(l)).map(l => l.trim());
    expect(grants).toEqual(['contents: read', 'contents: write', 'pull-requests: write', 'statuses: write']);
    expect(yaml.match(/^ {4}permissions:\n {6}contents: write\n {6}pull-requests: write\n {6}statuses: write\n/gm)).toHaveLength(1);
    for (const l of lines.filter(l => /^\s*-?\s*uses:/.test(l))) expect(l).toMatch(/uses: [\w./-]+@[0-9a-f]{40}\b/);
    expect(yaml).not.toContain('pull_request_target');
  });

  test('the dependency merge workflow acts only on a dependabot pull request from this repository on the commit CI tested', () => {
    expect(yaml).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(yaml).toContain("github.event.workflow_run.event == 'pull_request'");
    expect(yaml).toContain('select(.state == "open")');
    expect(yaml).toMatch(/jq 'length'\)" -eq 1 \]/);
    expect(yaml).toContain('.user.login == "dependabot[bot]"');
    expect(yaml).toContain('.head.repo.full_name == $repo');
    expect(yaml).toContain('.base.ref == $base');
    expect(yaml).toContain('.default_branch');
    expect(yaml).toContain('.head.sha == $sha');
  });

  test('the dependency merge workflow posts forger/verify and merges only when every other check passed', () => {
    const run = runLines().join('\n');
    expect(run).toContain('.name != "forger/verify"');
    expect(run).toContain('.conclusion != "success" and .conclusion != "skipped"');
    expect(run).toContain('.context != "forger/verify" and .state != "success"');
    expect(run).toContain('.name == "gates" and .conclusion == "success"');
    const post = run.indexOf('state=success -f context=forger/verify');
    const merge = run.indexOf('--squash --match-head-commit "$HEAD_SHA"');
    expect(post).toBeGreaterThan(run.indexOf('bad_statuses'));
    expect(merge).toBeGreaterThan(post);
    expect(run).not.toContain('--auto');
  });

  test('the dependency merge workflow keeps expressions out of run steps and never checks out the pull request', () => {
    const run = runLines();
    expect(run.length).toBeGreaterThan(0);
    expect(run.join('\n')).not.toContain('${{');
    expect(yaml).not.toContain('actions/checkout');
    expect(yaml).toMatch(/HEAD_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  });

  test('a behind dependency pull request is asked to rebase, not failed', () => {
    const run = runLines().join('\n');
    const behind = run.indexOf('= "behind" ]');
    const post = run.indexOf('context=forger/verify');
    expect(behind).toBeGreaterThan(run.indexOf('bad_statuses'));
    expect(behind).toBeLessThan(post);
    expect(run.slice(behind, post)).toContain('gh pr comment "$oldest" --body "@dependabot rebase"');
    expect(run.slice(behind, post)).toContain('exit 0');
  });

  test('one run asks at most one pull request to rebase', () => {
    const run = runLines().join('\n');
    expect(run).toContain('sort=created&direction=asc');
    expect(run).toContain('oldest=$n; break');
    expect(run.match(/@dependabot rebase/g)).toHaveLength(1);
  });
});
