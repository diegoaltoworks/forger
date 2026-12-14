# hooks

The harness hook that refuses what a worker is only asked not to do. The same
hook guards the manager.

It refuses `verify-note` from any session but the verifier's. It refuses a merge by hand, a push to the base branch and a forced push. It
refuses a command that names the tracker's site when the kind is `jira`. It refuses a commit status, a check run and an edit of the engine's state. For a worker started in a worktree it refuses a
write to, or a `cd` into, the loop's checkout outside that worktree. While
an engine is alive, it refuses state-changing git in the loop's checkout.

It also refuses what widens a worker's own way to a merge. That is an approval,
a workflow run, a secret, an edit of an issue and skipped git hooks.

## Files

- `shell.ts` - the simple commands of a command line, with quotes, chains,
  wrappers (`env`, `sudo`, `bash -c`, `eval`) and redirects resolved. Pure.
- `policy.ts` - `.forger/hooks.json`: the default rules, a project's own deny
  rules, and the defaults a policy drops. Pure.
- `line.ts` - the line a harness runs for the hook, which refuses a worker's call when the
  hook cannot run. Pure.
- `worker-actions.ts` - the refused actions above, read from a simple command's
  words. Pure.
- `decide.ts` - the worker's and the manager's decision over a tool call.
  Pure.

## Entry point

`index.ts`. The `hook` command in `cli/` reads the harness's call, the facts
and the policy, and writes a refusal to the event file as `worker_denied`.

## May import

Nothing outside this folder.
