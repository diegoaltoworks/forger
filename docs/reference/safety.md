# Safety

What keeps an unattended worker within bounds.

The worker runs headless. The `claude` adapter passes `--dangerously-skip-permissions` and the `codex` adapter `--dangerously-bypass-approvals-and-sandbox`; the other adapters pass no such flag. Keep the repo's
data-safety and write-scope rules in `.forger/process.md` explicit and enforced
by tests, not convention - the loop will do exactly what the backlog tells it to.

## What a worker receives

A worker steered by text in an issue or a repository can read whatever is in its environment, so it is never given the engine's.
On the host it starts from a built environment: the basics any process needs, its harness's credential, the GitHub token it
pushes with, its forger variables, and the names the project adds in `worker.env`. The tracker's token, the GitHub App's
private key and every other variable of the engine stay out. The verifier's run is built the same way, and a container receives
only named variables. [Adapters](adapters.md#credentials-in-a-sandbox) lists what passes.

## The container is narrow

With the `docker` sandbox a worker's container drops all capabilities, takes no new privileges and runs as the image's non-root user. The read-only verifier uses package-cache volumes apart from the worker's, so a worker cannot leave something for the verifier's install to pick up. `check sandbox` warns when the token passed in is the owner's own from the environment. [Run sandboxed](run-sandboxed.md) says how to give the worker a narrower one.

## The engine verifies and merges

A worker cannot judge its own work. Its job ends at "pull request open and gates green"; the engine verifies and merges
after the worker exits ([ADR 0027](../adr/0027-the-engine-verifies-and-merges-after-the-worker-exits.md)).

- `verify` and `merge` refuse to run for a worker.
- `verify` refuses a pull request that targets any branch but the base branch, before it records a verdict or posts a
  status. The record names the base, so a pull request cannot be judged against one branch and merged into another.
- The gates and the setup command come from the base branch, so a pull request cannot change the commands that judge it.
- Verdicts are kept outside every checkout and worktree: in `FORGER_STATE_HOME`, else `forger` under `XDG_STATE_HOME`, else
  `~/.local/state/forger`. Each record carries a seal made with a key in that folder. `merge` refuses a record with no seal,
  a wrong seal or a changed field.
- The worker's hook refuses a write to that folder and a read of the key.

**What this does not stop.** With the `host` sandbox a worker runs as the same system user as the engine. The hook
judges the commands it can read, not what a program such as an interpreter opens, so such a program can read the key and
write a record. The `docker` sandbox is the strong form: the engine's folder is not
in the container.

**Who can post the check.** Without a GitHub App, any holder of a token that writes commit statuses can set
`forger/verify` to success. That includes a worker, which pushes with such a token; only the hook refuses the call. `status`
prints which form the project has.

To close this, configure a GitHub App:

1. Set `credentials.github.source` to `app` and give the engine the app id and private key
   ([adapters](adapters.md#credentials-in-a-sandbox)). The app needs write access to commit statuses.
2. Run `setup --protect`. It binds the required check to the app, so GitHub ignores the same status from any other token.
3. Choose the `docker` sandbox, so a worker reads neither the app's private key nor the seal key.

A worker's token from the app cannot write statuses or checks.

## A pull request's code runs in the sandbox

When `verify` runs a pull request's own commands - the setup of its copy and, on a repository without CI, the gates - it runs
them through the configured sandbox with a read-only token, never as the engine's own commands. With the `docker` sandbox
they run in a container that clones the pull request's ref, away from the engine's credentials and the container socket. The
`host` sandbox gives no isolation from a pull request's code: it runs on the engine's machine with a worker's environment, so
choose `docker` when the code a worker writes must not reach the host.

## The hook layer

Layers hold a worker to its boundaries, earliest first: a harness hook
refuses the call before it runs, the engine reads the facts after the run, and
GitHub's branch protection refuses a merge without the `forger/verify` status.
The hook is the one that stops a mistake before it lands. It is a guard
against mistakes, not a sandbox: a reader of shell commands cannot see every
way a determined process could reach the same call, so it is one layer of
several, and the engine's facts and branch protection are the ones that hold.

`setup` installs `forger hook` as a PreToolUse hook in the harness's project
settings (`.claude/settings.json` for the default harness, which every worktree
checks out with the code). The command it writes names the plugin folder as `${FORGER_PLUGIN_ROOT:-$HOME/.forger/engine/plugins/forger}`: a worker runs the engine that started it (the engine exports `FORGER_PLUGIN_ROOT`), any other session runs the installed engine,
so the committed file holds no machine path. The engine names the worker's role, ticket and iteration in
the worker's environment; the hook reads them and judges each shell and edit
call against `.forger/hooks.json`. The decision is a pure function of the
policy and the call, and it reads through chains (`&&`, `;`, pipes), wrappers
(`env`, `sudo`, `bash -c`, `eval`), subshells, and the shell's keywords and
grouping (`if`, `while`, `for`, `case`, `{ }`, `!`), so a command inside a
conditional or a loop is judged as the command it is. A substitution is read as
a command of its own, inside double quotes too. A heredoc or here-string fed to
a shell is judged by its body. A script file run by a shell, by its path, or
with `source` or `.` is judged by its content: the hook reads regular files
only, up to a size limit, reads each file once, and refuses a chain of scripts
deeper than its limit. A script body is judged by the guarded actions only (the
rules below up to `leave-worktree`, `tracker-site` and `verify-note`), so a
script that runs a variable as a command, or runs its own arguments, is judged
by the guarded actions it names plainly. The default rules:

- `merge`: `gh pr merge` (with or without `-R` before the subcommand), and the
  merge endpoint or mutation reached through `gh api` or curl. A gh subcommand,
  an API method, or the endpoint of a call that writes (one that names a method,
  a field or an input) that the shell would expand
  (a variable, a substitution, a brace list, a glob) is refused too. A plain
  read of the API, with no method, field or input, may hold an expansion in its path. No worker merges: the engine does, after the run.
- `push-base`: a push to the base branch (`HEAD:main`, `--delete main`,
  `--all`, `--mirror`, a bare push while on it), a push to the engine's state
  branch, and a forced push (`-f`,
  `--force`, a `+` refspec), and a refspec the shell would expand. `--force-with-lease` to the worker's own branch is
  allowed, since a rebased branch needs it.
- `status-write`: writing commit statuses or check runs, so only the engine sets
  `forger/verify` and no worker writes a status the base branch requires; and
  changing branch protection or rulesets.
- `state-edit`: editing or removing the engine's state under `.forger/` (state,
  events, checks, HALT, lock, lease) or in the engine's own folder (the verdicts and the key that seals them), by an editor tool, a shell write,
  or any program that is not a reader given one of those paths; and removing or
  moving a folder that holds them. A path counts as state only under the project
  root, the loop's checkout or the engine's folder, so a fixture that looks like one is not.
- `leave-worktree`: for a worker the engine started in a worktree of its own
  (the engine names it in the worker's environment), an editor tool call, a
  `cd` or a shell write on a path in the loop's checkout outside that
  worktree. Another worker's worktree counts as outside. Reading the loop's
  checkout by path, and running the engine from it, stay allowed.

- `tracker-site`: with the tracker kind `jira`, a command that names the
  configured site's host or the vendor's gateway host. It is always on for a
  worker and no policy file drops it.
- `verify-note`: a call of `verify-note` from a session that is not the
  verifier of a running `verify`. It is always on, and no policy file drops it.
- `hidden-command`: in the command line itself (not in a script it runs), a
  command whose command word is a variable or a command substitution; a shell
  fed its commands from a pipe or a process substitution; a script written and
  run in the same command line; an alias for a tool (`alias`, `gh alias set`,
  `git -c alias.*`, `git config alias.*`); and a command that clears or changes
  the `FORGER_` variables that say the process is a worker, judged on the parsed
  words (an assignment, `unset`, `export`, `env -u` in any form, `env -i`), so
  text that only mentions a variable is not. Also a tool call whose name the hook
  does not know, unless it is one of the harnesses' ordinary tools (search, fetch,
  todo, sub-agent, memory, ask the user), which the tests check against a recorded
  payload of each harness. A tool of a tool server (`mcp__<server>__<tool>`) is
  allowed when `.forger/hooks.json` lists the server in `"servers"`, for example
  `{"servers": ["grafana"]}`, and refused otherwise. It is always
  on, and no policy file drops it.
- Actions that would widen a worker's own way to a merge, each always on and
  dropped by no policy file: `review-write` (approving or dismissing a review,
  by `gh pr review --approve`, the reviews and dismissals endpoints, or the review
  mutations); `workflow-run` (starting, enabling, re-running or cancelling a
  workflow or run by hand); `repo-config` (setting or deleting a secret or a
  variable, and editing the repository's settings, hooks, keys, collaborators or
  environments); `issue-edit` (editing an issue's body, title, labels or state,
  or closing, reopening, locking or deleting it; a worker comments, and the
  claim by assignee stays allowed); `git-hooks` (`--no-verify`, `commit -n`,
  `core.hooksPath` in a `-c` or `git config`, and the variables that switch git's
  hooks off or redirect them); and `approval-post` (`approve`, and a comment that
  carries the approval marker, the Decisions line `approve` writes). The last one
  matters because a worker that pushes with the owner's own token posts a
  comment as the owner, so the proof of who approved holds only if a worker
  cannot write one. A worker with an identity of its own is the strong form; the
  hook is the guard where it has none. The engine itself still edits issues and
  labels: the hook judges a worker's calls only.
- `no-project`: a worker whose working directory has no project root, except a
  lone `cd` back into a project. The
  worker is identified before the root is looked for, so leaving the project
  does not leave the hook. It is always on.

A refusal tells the worker what to do instead, and is appended to the event
file as `worker_denied`, with the ticket, the rule and the refused command. The command is recorded
with the value of every credential variable replaced by `[redacted]`: the model
and GitHub variables, the Jira API token and the GitHub App's private key. Worker
output is redacted for the same names before the engine records it. A
project adds rules of its own in `deny` (an id, a regular expression over each
simple command, and the message). The defaults ship on: a policy may drop one,
but `check hooks` fails until a waiver on `base.worker-hooks` records who
approved it, and it fails too when the harness's settings do not run the hook, or run it through a line that lets a call go
through when the hook cannot run (`hook-fails-open`, fixed by `setup --upgrade`), when it names `FORGER_PLUGIN_ROOT` with no fallback (`hook-no-fallback`, fixed by `setup --upgrade`), or when the engine the line resolves to in the session running the check does not exist (`hook-engine-missing`).

A hook that cannot run is not a hook that allows. The line `setup` installs passes the hook's exit status 0 and 2 through, and
for any other status (a wrong engine path, no `bun`, a kill) refuses the call when the session is a worker, and says the
session is not guarded and lets the call through otherwise. A payload the hook cannot read as JSON is refused for a worker
too. A session the engine did not start runs the installed engine; when that folder holds no engine, the hook's message names the folder it looked in and the fix (set `FORGER_PLUGIN_ROOT` to the engine's plugin folder, or run `setup --upgrade`), and the session is not guarded.

The same hook guards the manager: a call made without the worker role,
while an engine holds the lock, may not run a state-changing git command
(`checkout`, `switch`, `reset`, `stash`, `pull`, `merge`, `commit`, `rebase`
and the like) in the loop's checkout. Read-only git, and a worktree's own
checkout, are allowed.

The rule judges the repository a command acts on, read from `-C`, `--git-dir`,
`--work-tree` and a leading `cd`. A commit in another repository passes; a path
the hook cannot resolve (a variable, `~`) is treated as the loop's checkout and
refused. A heredoc body given to a program other than a shell is data, so a git
command quoted in one is not judged.
The manager reads `facts --json` instead, because a changed HEAD can move the
worker off its branch.

`verify` and `merge` also refuse a worker, and refuse to run from a changed engine checkout; that is told in [`engine.md`](engine.md#verifying-a-pr).

## The tracker's site is not the worker's

With the tracker kind `jira`, the worker's hook has one more rule, `tracker-site`.
A command that names the configured site's host, or the vendor's gateway host,
is refused with a message that points at `forger ticket <n>`; the engine reads and
moves the issues. The rule is on for every worker whatever `.forger/hooks.json`
says, and with the other kinds it refuses nothing. The engine's own calls are
not a worker's and are not judged by it. With this kind a pull request's title
begins with the issue's key and its body holds no closing reference: `verify`
and `merge` refuse one.

## A session stays in its own folder

The worker's hook refuses a `cd` or a write in the loop's checkout outside the
worker's worktree. A verifier is started by the engine and held by the same rules, and its
own folder is its copy of the pull request: it may `cd` into that copy and
write there, and nowhere else in the loop's checkout. A worker is still refused
in every verify copy.

## Guards hold

A guarantee (a coverage floor, a budget, a threshold, a test) is the owner's to
change, not the worker's. `check guards` runs with the other gates and fails a
diff that lowers a minimum, raises a maximum, changes a number whose direction
the key name does not give, deletes a guard or test file, or adds a skip to a
test. The owner records the change with `decide <n>`; naming the file in the
ticket's Decisions section lets that file through.

## A lockfile change has a reason

With the safety pack, `check safety` reports a change to a lockfile that no
reason covers, and names the file. The reason is the `dependencies` label on the
ticket of the branch (`feat/issue-<n>`), or a line in the pull request body that
starts with `Lockfile:` and says why. The opinion is `safety.lockfile-change`.
It warns by default. `"lockfile_change": "fail"` in `.forger/safety.json` makes
it fail the check; the pull request body can only be read once the pull request
is open, so until then the label is the one reason that passes. In CI the ticket
is read only when the job gives the tracker a token; the body is also read from
the pull request's event.

## A dependency bot's pull request merges on green CI

The base branch requires `forger/verify`, which only the engine posts for a
ticket's pull request, so a bot's update could never merge by itself. On a
GitHub tracker with the safety pack, `setup` writes
`.github/workflows/dependency-merge.yml`, generated for the project:

- It runs when a workflow of the repository that runs on `pull_request`
  completes; the file lists those workflows by name.
- It acts only on a successful `pull_request` run whose actor is the dependency
  bot (`dependabot[bot]`, and `renovate[bot]` when a Renovate configuration
  exists), from this repository and not a fork.
- It finds the one open pull request for the head commit and goes on only when
  its author is the bot, its base is the `base_branch` it reads from the
  workloop configuration at run time, and its head is still that commit.
- It goes on only when every check run on the commit has completed as success,
  skipped or neutral, and every commit status is success.
- When a Dependabot pull request is behind its base, it does not fail: it asks
  Dependabot to rebase the oldest open Dependabot pull request that is behind,
  one per run, so CI runs again on the rebased head and the open ones land in
  turn instead of racing.
- It posts `forger/verify` as success, naming a dependency update merged on green
  CI, then squash-merges that commit and deletes the branch. Majors are included:
  green CI decides for every bot update.
- Top-level permissions are `contents: read`; only the job has `contents: write`,
  `pull-requests: write` and `statuses: write`. Event values reach the script
  through `env`, the pull request is never checked out, and a concurrency group
  per head commit stops two runs merging one pull request.

`setup --upgrade` regenerates the file when the list of pull-request workflows
changed, and keeps a file the project refined, like any pack file. The opinion is
`safety.dependency-merge`: `check safety` fails when a project with a bot
configuration has no such file, or its list misses a workflow that runs on pull
requests, and names the missing one. A project that does not want it waives the
opinion in `.forger/waivers.json`. `setup` leaves the base branch's protection
as it is.

## A nightly scan reads what a pull request does not

`check safety` audits dependencies only when a pull request runs it, so an
advisory published after the last merge, and a secret in the history, would go
unseen. The workflow `.github/workflows/nightly.yml` runs every day and on
demand, from the default branch, and runs `bun audit` in each project with a
lockfile, OSV-Scanner on the same lockfiles as a second source of advisories,
and gitleaks over the full history. Its actions are pinned by commit and its
scanners by version and checksum.

A finding goes to one issue per scanner, labelled `audit`: the package, the
advisory and the fixed version for a dependency, the file, line, rule and commit
for a secret, never the secret itself. The next nightly run refreshes the open
issue instead of opening a second, and closes it on the first clean night. The
workflow has read access to the contents; only the job that writes issues has
`issues: write`. A scanner that fails to run fails the run, so a broken scan is
not read as a clean one.

## Static analysis runs on every pull request

The `semgrep` job in `.github/workflows/ci.yml` runs Semgrep, pinned by
version, with the TypeScript, JavaScript and GitHub Actions security rules on
every pull request and on pushes to main. It uploads the SARIF as an artifact.
A finding fails the job unless `.forger/semgrep-baseline.json` has an entry for
the same rule and file with a one-line reason. The baseline is the findings
accepted on the first day; each class of them has a follow-up ticket, and an
entry is deleted when its finding is fixed. No rule is switched off to get
green.

## A sensitive path has a threat note

`sensitive_paths` in `.forger/safety.json` is a list of globs for the paths that
handle a person's account or data. When the branch's diff touches one, `check
safety` (opinion `safety.threat-note`) reads the pull request body for a `##
Threat note` section holding at least one list item `what can go wrong: what the
change does about it`. It fails on a missing section, a section with only its
heading, and an item with nothing said about what is done, and names the
sensitive paths touched. With no `sensitive_paths` it finds nothing. The body is
read as for the lockfile reason. The check holds that the note exists and has its
parts; whether it is right is for the verifier and the owner.

These layers keep versions in hand:

- The dependency pass (`deps`) adopts new versions once they are older than
  `deps.cooldown_days`.
- The lockfile opinion stops drift: a version does not move inside other work
  without a word of why.
- The dependency audit (`safety.dependency-audit`) blocks versions with a known
  vulnerability.

The repository's own bot is configured in `.github/dependabot.yml`: weekly
security and version updates for each Bun project and for GitHub Actions, with
patch and minor updates grouped and each major alone. `deps` and the bot work
together: the bot opens the pull requests, `deps` plans update tickets under the
cooldown and closes the bot pull requests the base branch has overtaken. A bot
pull request merges on green CI through `.github/workflows/dependency-merge.yml`
(see above), and `forger/verify` on it is posted by that workflow, not the
engine. The
policy for reporting a vulnerability is `SECURITY.md`, and
`.github/CODEOWNERS` names the owner of the hook, the merge and verify path, the
supervisor and the workflows.

The `commit-authors` job in `.github/workflows/ci.yml` runs on each pull
request. It fails a commit whose author is not the repository's account or
Dependabot, and a commit message with a `Co-authored-by` line, and it names each
commit. The job holds a merge only when branch protection requires it.

A dependency bot sits beside the pass. When `setup` installs the safety pack and
finds a Renovate or Dependabot configuration, it prints the setting for the same
cooldown and the setting that groups patch and minor updates. It writes neither.

## A pull request that touches a guard file is held for the owner

A change to the files that guard the project is judged by the very change
it makes, so it is merged by the owner whatever the ticket's Merge section says.
The guard files are the hook's configuration, the file that installs
the hook in each supported harness, the Claude Code settings, the workloop configuration (the gates and the verify settings), the
safety configuration, and the CI workflows, plus the globs under `guard_paths` in
`.forger/safety.json`. A project adds to the defaults and cannot remove them; a
project with no `guard_paths` has the defaults. `merge` refuses such a pull
request and says which files hold it, and the loop leaves it open for the owner
as for an `owner reviews` ticket. An approval ahead of time does not lift the
hold. A pull request whose changed files cannot be read is held too. The held
pull request is the owner's to read with the threat note in front of them.

## What the state branch makes public

With `state.home` set to `branch`, anyone who can read the repository can read the state branch. In a public
repository that is everyone. The branch holds:

- `state.json`: the counters, the tickets done, declined and set aside, the last error, and each run in progress with its
  ticket, process id, session id and pipeline plan;
- `events/`: one line for each event, with its time, its ticket and its reason. The reason of a refused call can hold the
  command of the worker;
- `lease.json` and `supervisor-lease.json`: the random id of the machine, a process id, the times of the lease, and
  `state.host_name` when the project sets it.

Forger takes the machine out of these files before each push. The lease holds no host name. In every text, the project folder
becomes `.` and the home folder becomes `~`. The same is done to each text forger writes to the tracker.

**What this does not stop.** Forger replaces folders, not words: a user name or a host name that a command holds outside the
path of the home folder stays. The history of the branch is not changed, so a commit made by an earlier version
of forger still holds what it held.

## Access is reviewed

No check can decide who may read or change whose data. With the safety pack, set
`access_review.every_merged` in `.forger/safety.json` and the loop files one
access review after that many merges, unless one is still open. The reviewer
lists every route, handler or command that touches stored data, whose data it
is, and the test that shows another person is refused, then files a ticket per
missing test or refusal. `0`, or leaving it out, is off. The opinion is
`safety.access-reviewed`.
