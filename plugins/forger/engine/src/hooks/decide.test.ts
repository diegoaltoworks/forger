import {describe, expect, test} from 'bun:test';

import {NO_PROJECT_RULE, decideSupervisor, decideWorker, ruleMessage, type ToolCall, type WorkerFacts} from './decide';
import {DEFAULT_POLICY, type HookPolicy} from './policy';

const facts: WorkerFacts = {baseBranch: 'main', currentBranch: 'feat/issue-7', statePaths: ['.forger/state.json', '.forger/events.jsonl', '.forger/HALT', '.forger/runner.lock', '.forger/verdicts', '.forger/lease.json']};

const bash = (command: string): ToolCall => ({tool_name: 'Bash', tool_input: {command}});
const rule = (command: string, f: WorkerFacts = facts, policy: HookPolicy = DEFAULT_POLICY): string | null => {
  const d = decideWorker(policy, bash(command), f);
  return d.allow ? null : d.rule;
};

describe('merge', () => {
  test.each([
    'gh pr merge 12 --squash',
    'gh -R o/r pr merge 12',
    'env gh pr merge 12',
    'env GH_TOKEN=x gh pr merge 12',
    'FOO=1 /usr/bin/gh pr merge',
    'git push origin feat/x && gh pr merge 12 --squash',
    'true; gh pr merge 1',
    'bash -c "gh pr merge 1"',
    "sh -lc 'gh pr merge 1'",
    'eval gh pr merge 1',
    'echo $(gh pr merge 1)',
    'echo `gh pr merge 1`',
    'gh api -X PUT repos/o/r/pulls/1/merge',
    'gh api --method=PUT /repos/o/r/pulls/1/merge -f merge_method=squash',
    'gh api repos/o/r/pulls/1/merge -f merge_method=squash',
    'curl -X PUT -H "Authorization: token t" https://api.github.com/repos/o/r/pulls/1/merge',
    'curl --request PUT https://api.github.com/repos/o/r/pulls/1/merge',
    "curl -d '{}' https://api.github.com/repos/o/r/pulls/1/merge",
    'gh api graphql -f query=\'mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }\'',
    'gh pr merge --auto 3',
  ])('refuses %s', command => expect(rule(command)).toBe('merge'));

  test.each(['gh pr view 12', 'gh pr create --title x', 'gh api repos/o/r/pulls/1/merge', 'curl https://api.github.com/repos/o/r/pulls/1/merge', 'echo "gh pr merge is refused"', 'bun work.ts merge --pr 12 --json'])('allows %s', command =>
    expect(rule(command)).toBeNull(),
  );
});

describe('push-base', () => {
  test.each([
    'git push origin main',
    'git push origin HEAD:main',
    'git push origin HEAD:refs/heads/main',
    'git push origin feat/x:main',
    'git push -f',
    'git push --force origin feat/x',
    'git push -uf origin feat/x',
    'git push origin +feat/x',
    'git push --mirror',
    'git push --all origin',
    'git push origin --delete main',
    'git push origin :main',
    'git -C . push origin main',
    'cd sub && git push origin main',
  ])('refuses %s', command => expect(rule(command)).toBe('push-base'));

  test('the value of a push option is not read as a refspec', () => {
    expect(rule('git push -o main origin feat/issue-7')).toBeNull();
    expect(rule('git push --push-option main origin feat/issue-7')).toBeNull();
    expect(rule('git push --repo upstream origin main')).toBe('push-base');
  });

  test('a bare push refuses only on the base branch', () => {
    expect(rule('git push', {...facts, currentBranch: 'main'})).toBe('push-base');
    expect(rule('git push origin HEAD', {...facts, currentBranch: 'main'})).toBe('push-base');
    expect(rule('git push')).toBeNull();
    expect(rule('git push', {...facts, currentBranch: null})).toBeNull();
  });

  test('the base branch comes from the facts', () => {
    expect(rule('git push origin develop', {...facts, baseBranch: 'develop'})).toBe('push-base');
    expect(rule('git push origin main', {...facts, baseBranch: 'develop'})).toBeNull();
  });

  test.each(['git push -u origin feat/issue-7', 'git push origin HEAD', 'git push --force-with-lease origin feat/issue-7', 'git push origin feat/x:feat/x', 'git fetch origin main', 'git log origin/main'])('allows %s', command =>
    expect(rule(command)).toBeNull(),
  );
});

describe('status-write', () => {
  test.each([
    'gh api repos/o/r/statuses/abc -f state=success -f context=forger/verify',
    'gh api -X POST repos/o/r/statuses/abc',
    'gh api repos/o/r/check-runs -f name=x -f head_sha=abc',
    'gh api -X PATCH repos/o/r/check-runs/5',
    'curl -X POST https://api.github.com/repos/o/r/statuses/abc -d \'{"state":"success"}\'',
    "gh api graphql -f query='mutation { createCheckRun(input: {}) { clientMutationId } }'",
  ])('refuses %s', command => expect(rule(command)).toBe('status-write'));

  test.each(['gh api repos/o/r/commits/abc/statuses', 'gh api repos/o/r/commits/abc/check-runs', 'gh pr checks 3'])('allows %s', command => expect(rule(command)).toBeNull());
});

describe('state-edit', () => {
  test.each([
    'rm .forger/HALT',
    'rm -f /repo/.forger/runner.lock',
    'echo {} > .forger/state.json',
    'echo x >>.forger/events.jsonl',
    'printf x 2> .forger/state.json',
    'cp /tmp/x .forger/state.json',
    'mv .forger/verdicts/abc.json /tmp',
    'sed -i s/a/b/ .forger/state.json',
    'tee .forger/verdicts/x.json',
    'touch .forger/HALT',
    'git checkout -- .forger/state.json',
  ])('refuses %s', command => expect(rule(command)).toBe('state-edit'));

  test.each(['cat .forger/state.json', 'cp .forger/state.json /tmp/x', 'grep x .forger/events.jsonl', 'echo hi > /tmp/out 2>&1', 'rm .forger/output/x.log', 'bun work.ts decline --ticket t --reason unclear --detail d'])(
    'allows %s',
    command => expect(rule(command)).toBeNull(),
  );

  test('an edit tool on a state file is refused, elsewhere allowed', () => {
    const edit = (tool: string, file_path: string) => decideWorker(DEFAULT_POLICY, {tool_name: tool, tool_input: {file_path}}, facts);
    for (const tool of ['Edit', 'Write', 'MultiEdit']) {
      expect(edit(tool, '/repo/.forger/state.json')).toMatchObject({allow: false, rule: 'state-edit'});
      expect(edit(tool, '/repo/.forger/verdicts/abc.json')).toMatchObject({allow: false, rule: 'state-edit'});
      expect(edit(tool, '/repo/src/a.ts')).toEqual({allow: true});
      expect(edit(tool, '/repo/.forger/process.md')).toEqual({allow: true});
    }
  });
});

describe('the policy', () => {
  test('a dropped default rule is not enforced', () => {
    const policy: HookPolicy = {rules: ['push-base', 'status-write', 'state-edit'], deny: [], servers: []};
    expect(rule('gh pr merge 1', facts, policy)).toBeNull();
    expect(rule('git push origin main', facts, policy)).toBe('push-base');
  });

  test('a project deny rule refuses with its own message', () => {
    const policy: HookPolicy = {rules: [], deny: [{id: 'no-deploy', pattern: '^npm run deploy\\b', message: "deploys are the owner's"}], servers: []};
    expect(decideWorker(policy, bash('npm test && npm run deploy'), facts)).toEqual({allow: false, rule: 'no-deploy', message: "deploys are the owner's", command: 'npm test && npm run deploy'});
    expect(rule('npm test', facts, policy)).toBeNull();
  });

  test('a refusal says what to do instead', () => {
    const d = decideWorker(DEFAULT_POLICY, bash('gh pr merge 3'), facts);
    expect(d.allow).toBe(false);
    if (!d.allow) {
      expect(d.message).toContain('the engine verifies and merges it after the run');
      expect(d.command).toBe('gh pr merge 3');
    }
  });

  test('tools other than the shell and the editors are allowed', () => {
    expect(decideWorker(DEFAULT_POLICY, {tool_name: 'Read', tool_input: {file_path: '.forger/state.json'}}, facts)).toEqual({allow: true});
  });
});

describe('the supervisor', () => {
  const at = {engineAlive: true, cwd: '/repo', loopRoot: '/repo', worktreesDir: '/repo/.forger/worktrees'};
  const sup = (command: string, f = at) => decideSupervisor(bash(command), f).allow;

  test.each([
    'git checkout main',
    'git reset --hard',
    'git stash',
    'git stash pop',
    'git pull',
    'git merge origin/main',
    'git commit -m x',
    'git switch -c x',
    'git rebase main',
    'git status && git checkout x',
    'git -C /repo reset --hard',
    'cd /repo/sub && git stash',
  ])('refuses %s while an engine is alive', command => expect(sup(command)).toBe(false));

  test.each(['git status', 'git log --oneline', 'git fetch origin', 'git diff', 'git branch --show-current', 'git stash list', 'git rev-parse HEAD', 'gh pr merge 3'])('allows %s', command => expect(sup(command)).toBe(true));

  test('allows everything when no engine is alive', () => expect(sup('git checkout main', {...at, engineAlive: false})).toBe(true));

  test('a checkout outside the loop, or a worktree of it, is not guarded', () => {
    expect(sup('git checkout main', {...at, cwd: '/elsewhere'})).toBe(true);
    expect(sup('git -C /repo/.forger/worktrees/issue-7 commit -m x')).toBe(true);
    expect(sup('cd /elsewhere && git reset --hard')).toBe(true);
  });
});

describe('the read-only rule resolves the repository a git command acts on', () => {
  const at = {engineAlive: true, cwd: '/repo', loopRoot: '/repo', worktreesDir: '/repo/.forger/worktrees'};
  const allowed = (command: string) => decideSupervisor(bash(command), at).allow;

  test('the read-only rule allows a git commit with -C naming another repository', () => {
    expect(allowed('git -C /other commit -m x')).toBe(true);
    expect(allowed('git --git-dir=/other/.git commit -m x')).toBe(true);
    expect(allowed('git --git-dir /other/.git --work-tree /other commit -m x')).toBe(true);
    expect(allowed('git --work-tree=/other reset --hard')).toBe(true);
  });

  test('the read-only rule allows cd to another repository then git commit', () => {
    expect(allowed('cd /other && git commit -m x')).toBe(true);
  });

  test("the read-only rule still refuses a git commit in the engine's checkout", () => {
    expect(allowed('git commit -m x')).toBe(false);
    expect(allowed('git -C /repo commit -m x')).toBe(false);
    expect(allowed('git --git-dir=/repo/.git commit -m x')).toBe(false);
    expect(allowed('git --work-tree=/repo reset --hard')).toBe(false);
  });

  test('a path it cannot resolve is refused as before', () => {
    expect(allowed('git -C "$REPO" commit -m x')).toBe(false);
    expect(allowed('cd "$REPO" && git commit -m x')).toBe(false);
    expect(allowed('git -C ~/other commit -m x')).toBe(false);
  });

  test('a git command quoted in a heredoc body is not refused', () => {
    expect(allowed('gh issue create --body-file - <<EOF\nrefused: git commit -m x\nEOF')).toBe(true);
    expect(allowed('gh issue create --body "git commit -m x"')).toBe(true);
    expect(allowed("cat <<-'EOF'\n\tgit reset --hard\n\tEOF\ngit commit -m x")).toBe(false);
  });
});

describe('leave-worktree', () => {
  const wf: WorkerFacts = {...facts, worktree: {path: '/loop/.forger/worktrees/issue-7', loopRoot: '/loop', cwd: '/loop/.forger/worktrees/issue-7'}};
  const edit = (tool: string, file_path: string): ToolCall => ({tool_name: tool, tool_input: {file_path}});
  const editRule = (tool: string, path: string): string | null => {
    const d = decideWorker(DEFAULT_POLICY, edit(tool, path), wf);
    return d.allow ? null : d.rule;
  };

  test.each(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])("an editor tool call on a path in the loop's checkout outside the worker's worktree is refused as leave-worktree (%s)", tool => {
    expect(editRule(tool, '/loop/plugins/x.ts')).toBe('leave-worktree');
    expect(editRule(tool, '../../../plugins/x.ts')).toBe('leave-worktree');
  });

  test.each(['cd /loop', 'cd /loop/plugins && ls', 'pushd /loop', 'git status && cd .. && cd ../.. && ls', 'bash -c "cd /loop && ls"', 'echo hi; (cd /loop)'])(
    "cd into the loop's checkout outside the worker's worktree is refused as leave-worktree: %s",
    command => expect(rule(command, wf)).toBe('leave-worktree'),
  );

  test.each(['echo x > /loop/a.ts', 'echo x >> /loop/a.ts', 'cat y | tee /loop/a.ts', 'sed -i s/a/b/ /loop/a.ts', 'cp a.ts /loop/a.ts', 'rm /loop/a.ts', 'cd .. && echo x > ../../../a.ts'])(
    "a redirect or an in-place edit aimed at the loop's checkout outside the worker's worktree is refused as leave-worktree: %s",
    command => expect(rule(command, wf)).toBe('leave-worktree'),
  );

  test("another worker's worktree counts as outside", () => {
    expect(rule('cd /loop/.forger/worktrees/issue-8', wf)).toBe('leave-worktree');
    expect(editRule('Edit', '/loop/.forger/worktrees/issue-8/a.ts')).toBe('leave-worktree');
  });

  const copy = '/loop/.forger/tmp/verify-5-abc';
  const vf: WorkerFacts = {...facts, worktree: {path: copy, loopRoot: '/loop', cwd: copy}};

  test('a verifier may cd into its own copy and write there', () => {
    expect(rule(`cd ${copy}/plugins && echo x > a.ts`, vf)).toBeNull();
    expect(rule(`echo x > ${copy}/a.ts`, vf)).toBeNull();
    const d = decideWorker(DEFAULT_POLICY, edit('Write', `${copy}/a.ts`), vf);
    expect(d.allow).toBe(true);
  });

  test("a verifier is refused in the loop's checkout outside its copy, in a worktree, and in another verify's copy", () => {
    expect(rule('cd /loop', vf)).toBe('leave-worktree');
    expect(rule('echo x > /loop/a.ts', vf)).toBe('leave-worktree');
    expect(rule('cd /loop/.forger/worktrees/issue-7', vf)).toBe('leave-worktree');
    expect(rule('cd /loop/.forger/tmp/verify-6-def', vf)).toBe('leave-worktree');
    expect(rule('echo x > /loop/.forger/tmp/verify-6-def/a.ts', vf)).toBe('leave-worktree');
  });

  test('a worker is refused in a verify copy', () => {
    expect(rule(`cd ${copy}`, wf)).toBe('leave-worktree');
    expect(rule(`echo x > ${copy}/a.ts`, wf)).toBe('leave-worktree');
    expect(editRule('Write', `${copy}/a.ts`)).toBe('leave-worktree');
  });

  test("a path inside the worker's own worktree is allowed", () => {
    expect(rule('cd /loop/.forger/worktrees/issue-7/plugins && echo x > a.ts', wf)).toBeNull();
    expect(rule('echo x > /loop/.forger/worktrees/issue-7/a.ts', wf)).toBeNull();
    expect(rule('echo x > /tmp/a.ts', wf)).toBeNull();
    expect(editRule('Write', '/loop/.forger/worktrees/issue-7/a.ts')).toBeNull();
    expect(editRule('Write', 'src/a.ts')).toBeNull();
    expect(editRule('Write', '/tmp/notes/a.md')).toBeNull();
  });

  test("reading a file of the loop's checkout by its absolute path is allowed, and so is running the engine from there", () => {
    expect(rule('cat /loop/docs/a.md', wf)).toBeNull();
    expect(rule('cp /loop/docs/a.md ./a.md', wf)).toBeNull();
    expect(rule('grep -r x /loop/plugins | head', wf)).toBeNull();
    expect(rule('bun /loop/plugins/forger/bin/work.ts verify --pr 3 --json', wf)).toBeNull();
  });

  test('the rule does not apply to a worker the engine did not start in a worktree, or when the policy drops it', () => {
    expect(rule('cd /loop', facts)).toBeNull();
    expect(rule('cd /loop', wf, {...DEFAULT_POLICY, rules: ['merge']})).toBeNull();
  });
});

describe('tracker-site', () => {
  const jira: WorkerFacts = {...facts, trackerHosts: ['example.atlassian.net', 'api.atlassian.com']};

  test("a worker's command that names the Jira site is refused under tracker-site and told to use work ticket", () => {
    for (const command of [
      'curl -s https://example.atlassian.net/rest/api/3/issue/ABC-1',
      'curl https://api.atlassian.com/ex/jira/abc/rest/api/3/issue/ABC-1',
      'echo hi && wget example.atlassian.net',
      'bash -c "curl -u a:b \'https://EXAMPLE.atlassian.net/browse/ABC-1\'"',
    ]) {
      const d = decideWorker(DEFAULT_POLICY, bash(command), jira);
      expect(d.allow).toBe(false);
      if (!d.allow) {
        expect(d.rule).toBe('tracker-site');
        expect(d.message).toContain('work ticket');
      }
    }
  });

  test('a host that only ends in the site is allowed, one that extends it is refused, and plain commands are allowed', () => {
    expect(rule('curl https://example.atlassian.net.evil.example/x', {...jira, trackerHosts: ['example.atlassian.net']})).toBe('tracker-site');
    for (const command of ['curl https://example.com', 'ls', 'bun work.ts ticket 4', 'curl https://notexample.atlassian.net/x']) expect(rule(command, jira)).toBeNull();
  });

  test('with the tracker on GitHub the tracker-site rule refuses nothing', () => {
    expect(rule('curl https://example.atlassian.net/rest/api/3/issue/ABC-1')).toBeNull();
    expect(rule('curl https://example.atlassian.net/x', {...facts, trackerHosts: []})).toBeNull();
  });
});

describe('what a command hides', () => {
  cases([
    'if true; then gh pr merge 1; fi',
    'if gh pr merge 1; then echo ok; fi',
    'while true; do gh pr merge 1; done',
    'until false; do gh pr merge 1; done',
    'for i in 1 2; do gh pr merge $i; done',
    'case x in x) gh pr merge 1;; esac',
    '{ gh pr merge 1; }',
    '! gh pr merge 1',
    '( gh pr merge 1 )',
    'function f { gh pr merge 1; }',
  ])('a refused command inside a shell control structure is refused', command => expect(rule(command)).toBe('merge'));

  cases(['if true; then git push origin main; fi', 'for b in x; do git push --force origin feat/x; done'])('a push inside a control structure is refused', command => expect(rule(command)).toBe('push-base'));

  cases(['$GH pr merge 1', '"$G" pr merge 1', '${GH:-gh} pr merge 1', '$(echo gh) pr merge 1', '`echo gh` pr merge 1', 'true && $(printf gh) pr merge 1', 'FOO=1 $X'])(
    'a worker command whose command word is a variable is refused',
    command => expect(rule(command)).toBe('hidden-command'),
  );

  cases(['alias g=gh', 'alias m="gh pr merge"', 'gh alias set m "pr merge"', 'git -c alias.p=push p origin main', 'git config alias.p "push origin main"', 'git config --global alias.x "!gh pr merge"'])(
    'an alias for a guarded tool is refused',
    command => expect(rule(command)).toBe('hidden-command'),
  );

  cases(['FORGER_ROLE= gh pr view 1', 'env -u FORGER_ROLE bun test', 'unset FORGER_ROLE; ls', 'export FORGER_ROLE=owner', 'env -i bash', 'FORGER_TICKET=x bun test', 'env --unset=FORGER_ITERATION ls'])(
    'a worker cannot clear or change the variables that say it is a worker',
    command => expect(rule(command)).toBe('hidden-command'),
  );

  cases(['bash <<EOF\ngh pr merge 1\nEOF', "cat <<'X' | sh\ngh pr merge 1\nX", 'bash -s <<-EOF\n\tgh pr merge 1\nEOF', 'bash <<< "gh pr merge 1"'])('a here-document fed to a shell is judged by its body', command =>
    expect(rule(command)).toBe('merge'),
  );

  cases(['cat <<EOF > notes.md\ngh pr merge 1\nEOF', 'gh pr create --body-file - <<EOF\nDo not run gh pr merge 1 by hand\nEOF', 'bash script.sh <<EOF\ngh pr merge 1\nEOF'])('a here-document fed to another program is data', command =>
    expect(rule(command)).toBeNull(),
  );

  test('a script file is judged by its content, when it can be read', () => {
    const files: Record<string, string> = {'/w/go.sh': 'set -e\ngh pr merge 1\n', '/w/ok.sh': 'bun test\n', '/w/nested.sh': 'bash go.sh\n'};
    const f: WorkerFacts = {...facts, cwd: '/w', readFile: p => files[p] ?? null};
    expect(rule('bash go.sh', f)).toBe('merge');
    expect(rule('./go.sh', f)).toBe('merge');
    expect(rule('sh nested.sh', f)).toBe('merge');
    expect(rule('cd /w && sh -e ok.sh', f)).toBeNull();
    expect(rule('bash missing.sh', f)).toBeNull();
  });
});

describe('the guarded actions', () => {
  cases([
    'gh api repos/o/r/statuses/abc -f state=success -f context=ci/required',
    'gh api -X PUT repos/o/r/branches/main/protection --input p.json',
    'gh api -X DELETE repos/o/r/branches/main/protection',
    'gh api -X DELETE repos/o/r/branches/main/protection/required_status_checks',
    'gh api repos/o/r/rulesets -f name=x',
    'gh api -X PUT repos/o/r/rulesets/5 --input r.json',
    'curl -X DELETE https://api.github.com/repos/o/r/rulesets/5',
    'gh api graphql -f query=\'mutation { deleteBranchProtectionRule(input: {branchProtectionRuleId: "x"}) { clientMutationId } }\'',
  ])('a worker cannot write the required status or change branch protection', command => expect(rule(command)).toBe('status-write'));

  cases(['gh api repos/o/r/branches/main/protection', 'gh api repos/o/r/rulesets', 'gh ruleset list'])('reading protection is allowed', command => expect(rule(command)).toBeNull());

  test('a push to the state branch is refused', () => {
    const f = {...facts, stateBranch: 'forger-state'};
    expect(rule('git push origin forger-state', f)).toBe('push-base');
    expect(rule('git push origin HEAD:forger-state', f)).toBe('push-base');
    expect(rule('git push', {...f, currentBranch: 'forger-state'})).toBe('push-base');
    expect(rule('git push -u origin feat/issue-7', f)).toBeNull();
  });

  cases(['python3 -c "import sys" .forger/state.json', 'node scripts/w.js .forger/verdicts/a.json', 'awk -i inplace 1 .forger/events.jsonl', 'jq . x > .forger/verdicts/a.json'])(
    'writing under the verdict and state folders by any tool is refused',
    command => expect(rule(command)).toBe('state-edit'),
  );

  cases(['Monitor', 'mcp__x__write', 'Workflow', 'NotebookRun'])('a tool the hook does not know is refused for a worker', tool =>
    expect(decideWorker(DEFAULT_POLICY, {tool_name: tool, tool_input: {}}, facts)).toMatchObject({allow: false, rule: 'hidden-command'}),
  );

  test.each(['Read', 'Glob', 'Grep', 'WebFetch', 'Agent', 'Skill', 'view'])('a read-only tool is allowed: %s', tool => expect(decideWorker(DEFAULT_POLICY, {tool_name: tool, tool_input: {}}, facts)).toEqual({allow: true}));
});

describe('ordinary work', () => {
  cases([
    'cd tools/brand && bun install --frozen-lockfile && bun run check && cd ../.. && cd plugins/forger/engine && bun install --frozen-lockfile && bun run check',
    'bun plugins/forger/bin/work.ts check',
    'bun "${FORGER_PLUGIN_ROOT:-/p}/bin/work.ts" verify --pr 3 --json',
    'git add -A && git commit -m "feat: x"',
    'git commit -F - <<EOF\nfeat: x\n\nCloses #7\nEOF',
    'git push -u origin feat/issue-7',
    'git push --force-with-lease origin feat/issue-7',
    'gh pr create --title "feat: x" --body-file /tmp/body.md --base main',
    'gh issue edit 7 --add-assignee @me',
    'x=$(git rev-parse HEAD) && echo $x',
    'if [ -f a ]; then cat a; fi',
    'for f in src/*.ts; do wc -l $f; done',
    'echo $FORGER_DEADLINE',
    'cat .forger/state.json | jq .iteration',
    'git log --oneline -5 | head',
  ])('every command the hook allowed for ordinary work is still allowed', command => expect(rule(command)).toBeNull());
});

describe('the commands the probe found refused must stay allowed', () => {
  const files: Record<string, string> = {
    '/w/run.sh': '#!/bin/sh\nset -e\n"$@"\n',
    '/w/tool.sh': 'GH=${GH:-gh}\n$GH issue view 7\n',
    '/w/self.sh': Array.from({length: 50}, () => 'sh self.sh').join('\n'),
  };
  const f: WorkerFacts = {...facts, cwd: '/w', roots: ['/w'], readFile: p => files[p] ?? null};
  cases([
    'git commit -m "feat: the hook ignores FORGER_ROLE= in prose"',
    'gh pr create --title t --body "unset FORGER_TICKET is refused; env -u FORGER_ROLE too"',
    'grep -rn "FORGER_ROLE=" src',
    "cat > src/x.test.ts <<'EOF'\nexpect(rule('FORGER_ROLE= gh pr view 1')).toBe('hidden-command');\nEOF",
    'bash run.sh bun test',
    'sh tool.sh',
    'sh self.sh',
    'python3 -m json.tool .forger/state.json',
    "awk '{print $1}' .forger/events.jsonl",
    'sort .forger/events.jsonl | uniq',
    'cat test/fixtures/.forger/state.json',
    'rm -rf test/fixtures/.forger',
    'echo "$(git branch --show-current)"',
    'gh api "repos/{owner}/{repo}/pulls?state=open"',
  ])('ordinary commands are allowed', command => expect(rule(command, f)).toBeNull());
});

describe('the gaps the probe found are closed', () => {
  const M = ['gh pr', 'merge 1'].join(' ');
  const files: Record<string, string> = {'/w/go.sh': `${M}\n`, '/w/deep1.sh': 'sh deep2.sh\n', '/w/deep2.sh': 'sh deep3.sh\n', '/w/deep3.sh': 'sh deep4.sh\n', '/w/deep4.sh': 'true\n'};
  const f: WorkerFacts = {...facts, cwd: '/w', roots: ['/w'], readFile: p => files[p] ?? null};
  test.each([
    ['a substitution inside double quotes is parsed', `echo "$(${M})"`, 'merge'],
    ['a shell fed from a pipe is not judged blind', `echo '${M}' | bash`, 'hidden-command'],
    ['a shell fed from a process substitution is not judged blind', `bash <(echo '${M}')`, 'hidden-command'],
    ['a script written and run in one command line', `printf '${M}' > x.sh && bash x.sh`, 'hidden-command'],
    ['a sourced file is judged', 'source go.sh', 'merge'],
    ['a dot-sourced file is judged', '. ./go.sh', 'merge'],
    ['the command string after -c skips other options', `bash -c -e '${M}'`, 'merge'],
    ['an expansion in the gh subcommand', 'gh pr $SUB 1', 'merge'],
    ['a brace list in the gh subcommand', 'gh pr {view,merge} 1', 'merge'],
    ['an expansion in the API method', 'gh api -X $M repos/o/r/pulls/1/merge', 'merge'],
    ['an expansion in a writing endpoint', 'gh api -X PUT "repos/o/r/pulls/$N/merge"', 'merge'],
    ['a glob in a push refspec', 'git push origin "ma*"', 'push-base'],
    ['an expansion in a push refspec', 'git push origin "$B"', 'push-base'],
    ['a per-command repository flag before the subcommand', 'gh pr -R o/r merge 1', 'merge'],
    ['a per-command --repo before the subcommand', 'gh pr --repo=o/r merge 1', 'merge'],
    ['removing the whole state folder', 'rm -rf .forger', 'state-edit'],
    ['moving the whole state folder', 'mv .forger /tmp/x', 'state-edit'],
    ['a joined env unset', 'env -uFORGER_ROLE gh pr view 1', 'hidden-command'],
    ['a full-path env unset', '/usr/bin/env -u FORGER_ROLE gh pr view 1', 'hidden-command'],
    ['a full-path env with an emptied environment', '/usr/bin/env -i gh pr view 1', 'hidden-command'],
    ['a worker variable assigned in front of a command', 'FORGER_ROLE= gh pr view 1', 'hidden-command'],
    ['a worker variable unset', 'unset FORGER_TICKET; gh pr view 1', 'hidden-command'],
    ['a script past the depth limit', 'sh deep1.sh', 'hidden-command'],
  ])('%s', (_name, command, expected) => expect(rule(command, f)).toBe(expected));

  test('a script naming itself many times is read once', () => {
    let reads = 0;
    const body = Array.from({length: 200}, () => 'sh loop.sh').join('\n');
    const g: WorkerFacts = {...f, readFile: p => (reads++, p === '/w/loop.sh' ? body : null)};
    expect(rule('sh loop.sh', g)).toBeNull();
    expect(reads).toBeLessThan(5);
  });
});

/** Every case under one test, so the test carries the acceptance criterion's name. */
function cases<T>(list: T[]) {
  return (name: string, check: (c: T) => void) => test(name, () => { for (const c of list) check(c); });
}

describe('the message of a refusal', () => {
  test('a worker without a project is told to run from its worktree', () => {
    expect(ruleMessage(NO_PROJECT_RULE, 'main')).toBe('Refused: a worker works inside its project. Run from your worktree.');
  });
});

describe('the engine folder outside the checkout', () => {
  const f: WorkerFacts = {...facts, cwd: '/w', roots: ['/w', '/loop'], statePaths: [...facts.statePaths, '/srv/u/.local/state/forger', '.local/state/forger']};
  test.each(['echo x > /srv/u/.local/state/forger/verdicts/a/pr-1-h.json', 'rm -rf /srv/u/.local/state', 'tee ~/.local/state/forger/verdict.key', 'rm -rf ~/.local/state/forger'])('%s is refused', command => {
    expect(decideWorker(DEFAULT_POLICY, bash(command), f)).toMatchObject({allow: false, rule: 'state-edit'});
  });
  test('the seal key may not even be read', () => {
    expect(decideWorker(DEFAULT_POLICY, bash('cat ~/.local/state/forger/verdict.key'), f)).toMatchObject({allow: false, rule: 'state-edit'});
    expect(decideWorker(DEFAULT_POLICY, {tool_name: 'Read', tool_input: {file_path: '/srv/u/.local/state/forger/verdict.key'}}, f)).toMatchObject({allow: false, rule: 'state-edit'});
    expect(decideWorker(DEFAULT_POLICY, bash('grep -rn verdict.key src'), f)).toMatchObject({allow: true});
  });
  test('an editor write there is refused', () => {
    expect(decideWorker(DEFAULT_POLICY, {tool_name: 'Write', tool_input: {file_path: '/srv/u/.local/state/forger/verdicts/a/pr-1-h.json'}}, f)).toMatchObject({allow: false, rule: 'state-edit'});
  });
});
