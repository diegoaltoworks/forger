import {describe, expect, test} from 'bun:test';

import {decideWorker, type WorkerFacts} from './decide';
import {DEFAULT_POLICY} from './policy';

const facts: WorkerFacts = {baseBranch: 'main', currentBranch: 'feat/issue-7', statePaths: ['.forger/state.json']};

const rule = (command: string, f: WorkerFacts = facts): string | null => {
  const d = decideWorker(DEFAULT_POLICY, {tool_name: 'Bash', tool_input: {command}}, f);
  return d.allow ? null : d.rule;
};

describe('a worker cannot approve a review, run a workflow or set a secret', () => {
  test.each([
    ['gh pr review 5 --approve', 'review-write'],
    ['gh pr review 5 -a -b ok', 'review-write'],
    ['gh -R o/r pr review 5 --approve', 'review-write'],
    ['env gh pr review 5 --approve', 'review-write'],
    ['gh api -X POST repos/o/r/pulls/5/reviews -f event=APPROVE', 'review-write'],
    ['gh api repos/o/r/pulls/5/reviews -f event=APPROVE', 'review-write'],
    ['gh api -X PUT repos/o/r/pulls/5/reviews/9/dismissals -f message=x', 'review-write'],
    ['gh api graphql -f query=\'mutation { dismissPullRequestReview(input: {}) { clientMutationId } }\'', 'review-write'],
    ['gh workflow run ci.yml', 'workflow-run'],
    ['gh workflow enable ci.yml', 'workflow-run'],
    ['gh run rerun 123', 'workflow-run'],
    ['gh api -X POST repos/o/r/actions/workflows/ci.yml/dispatches -f ref=main', 'workflow-run'],
    ['gh api -X POST repos/o/r/actions/runs/1/rerun', 'workflow-run'],
    ['gh secret set TOKEN --body x', 'repo-config'],
    ['gh secret delete TOKEN', 'repo-config'],
    ['gh variable set NAME --body x', 'repo-config'],
    ['gh api -X PUT repos/o/r/actions/secrets/TOKEN -f encrypted_value=x', 'repo-config'],
    ['gh api -X PATCH repos/o/r -f private=false', 'repo-config'],
    ['gh api --method=PUT repos/o/r/collaborators/someone', 'repo-config'],
    ['gh repo edit --enable-issues=false', 'repo-config'],
    ['bash -c "gh secret set T"', 'repo-config'],
  ])('refuses %s', (command, expected) => expect(rule(command)).toBe(expected));
});

describe('a worker cannot edit an issue body or its labels', () => {
  test.each([
    'gh issue edit 7 --body x',
    'gh issue edit 7 -F body.md',
    'gh issue edit 7 --add-label bug',
    'gh issue edit 7 --title x',
    'gh issue edit 7 --add-assignee @me --add-label x',
    'gh issue close 7',
    'gh issue reopen 7',
    'gh issue delete 7',
    'gh issue lock 7',
    'gh api -X PATCH repos/o/r/issues/7 -f state=closed',
    'gh api -X POST repos/o/r/issues/7/labels -f labels[]=x',
    'gh api -X DELETE repos/o/r/issues/7/labels/x',
    'gh api graphql -f query=\'mutation { closeIssue(input: {issueId: "x"}) { clientMutationId } }\'',
    'gh api graphql -f query=\'mutation { addLabelsToLabelable(input: {}) { clientMutationId } }\'',
  ])('refuses %s', command => expect(rule(command)).toBe('issue-edit'));
});

describe('a commit that skips git hooks is refused for a worker', () => {
  test.each([
    'git commit --no-verify -m x',
    'git commit -n -m x',
    'git commit -nm x',
    'git commit -an',
    'git push --no-verify origin feat/x',
    'git -c core.hooksPath=/dev/null commit -m x',
    'git config core.hooksPath /tmp/none',
    'git config --local core.hooksPath ""',
    'HUSKY=0 git commit -m x',
    'GIT_CONFIG_COUNT=1 git commit -m x',
    'git merge --no-verify other',
    'bash -c "git commit --no-verify -m x"',
  ])('refuses %s', command => expect(rule(command)).toBe('git-hooks'));
});

describe('a worker cannot post an approval', () => {
  test.each([
    'work approve 7',
    'bun plugins/forger/bin/work.ts approve 7',
    'bun "$FORGER_PLUGIN_ROOT/bin/work.ts" approve 7 --json',
    'gh issue comment 7 --body "- 2026-12-13, someone: approved"',
    'gh issue comment 7 -b "notes\n- 2026-12-13, someone: approved"',
    'gh pr comment 5 --body "- 2026-12-13, someone: approval withdrawn"',
    'gh api -X POST repos/o/r/issues/7/comments -f body="- 2026-12-13, someone: approved"',
  ])('refuses %s', command => expect(rule(command)).toBe('approval-post'));

  test('reads a comment body from a file', () => {
    const f: WorkerFacts = {...facts, cwd: '/w', readFile: p => (p === '/w/body.md' ? '- 2026-12-13, someone: approved\n' : null)};
    expect(rule('gh issue comment 7 --body-file body.md', f)).toBe('approval-post');
    expect(rule('gh issue comment 7 -F body.md', f)).toBe('approval-post');
    expect(rule('gh issue comment 7 --body-file other.md', f)).toBeNull();
  });
});

describe('a worker can still comment on its issue and open its pull request', () => {
  test.each([
    'gh issue comment 7 --body "the build is green"',
    'gh issue comment 7 --body "the owner approved this earlier"',
    'gh issue edit 7 --add-assignee @me',
    'gh issue edit 7 --remove-assignee @me',
    'gh issue view 7',
    'gh issue list --label ready-for-agent',
    'gh issue create --title x --body y',
    'gh pr create --title x --body y --base main',
    'gh pr edit 5 --body x',
    'gh pr comment 5 --body "pushed"',
    'gh pr review 5 --comment --body "looks fine"',
    'gh pr view 5',
    'gh pr diff 5 --name-only',
    'gh run view 5 --log-failed',
    'gh run list',
    'gh workflow list',
    'gh secret list',
    'gh repo view',
    'gh api repos/o/r',
    'gh api repos/o/r/issues/7',
    'gh api repos/o/r/pulls/5/reviews',
    'gh api -X POST repos/o/r/issues/7/comments -f body=hello',
    'git commit -m "feat: x"',
    'git commit -am "feat: x"',
    'git push -u origin feat/issue-7',
    'git push -n origin feat/issue-7',
    'git config user.name x',
    'bun plugins/forger/bin/work.ts verify --pr 5 --json',
  ])('allows %s', command => expect(rule(command)).toBeNull());
});

describe('a graphql call that writes nothing guarded', () => {
  test('is allowed', () => {
    expect(rule("gh api graphql -f query='query { viewer { login } }'")).toBeNull();
  });
});
