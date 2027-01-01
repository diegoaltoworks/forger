# cli

The command line: it parses the flags, finds the consumer repo and runs the
handler of a command. This is the composition root, the one place that hands
the real `CommandRunner` and agent spawn from `adapters/` to the core.

## Files

- `main.ts` - `main` and `findProjectRoot` (the git top-level, else the
  nearest forger folder, never home). It builds the command context. Touches
  the world (cwd, home, files).
- A command reaches the terminal through `ctx.out` and `ctx.err`.
  It sets its exit code with `ctx.setExitCode` and builds from `ctx.adapters`.
  So a test calls its `run` with fakes. Use these in each command you add or change.
- `one-ticket/` - `run --ticket <n>`: checks the flags, runs the one ticket and sets the exit code of its end.
- `registry.ts` - every command in usage order; the usage text is generated
  from it. Pure.
- `command.ts`, `flags.ts` - the command shape, the stages and the flag table.
  Pure.
- `pipeline.ts` - `pipeline --json`: reads the ticket's labels and knock-on through `gh`.
  It reads the branch's changed files against the paths of `ui.json`. It hands these to `pipeline/`.
- `critique.ts` - `critique --pr`: wires the PR, the tracker (`gh issue create`) and the agent into `critique/`.
- `intake/` - `intake --issue`: reads the issue through `tracker/` and asks `loop/approval` what to do.
  It runs a session that only reads a checkout of the base, and posts one comment.
- `replay.ts` - the `replay` command. `--file` files stored requests through `replay/`. `--refusals` offers each bad merge to the merge decision.
- `contract.ts` - `contract --slot`: gathers the diff, the ticket's criteria
  and the gates command. It hands them to the validators in `pipeline/` and
  records the attempt.
- `supervise/` - `supervise`: reads each loop's facts as `orient` does. It runs what `supervisor/process` decides as engine commands.
  With `--once` it takes one tick. With `--repos` it runs until signalled.
  With `--unit` it prints what keeps it alive. The lease read here also tells `status` and `orient` who holds a loop.
- `verify-note/` - `verify-note`: the verifier reports one judgement, through `loop/verify-progress`.
- `owner/` - the commands that record the owner's word.
  One, `decide <n>`, writes an answer on the issue.
  Another, `approve <n>`, records an approval ahead of time.
  `send-back --pr N` returns an owner-review pull request to the loop.
  A last one lists what waits for the owner, as `desk`, and records nothing.
- `split/` - `split <n>`: files a declined ticket's parts as drafts through `loop/split`.
- `launcher/` - `install`, `link` and `unlink`.
  `pinned.ts` picks the engine version the project names.
  `bin/work.ts` calls it before `main`.
- `intent.ts` - `intent --request`: reads the repo's manifest dependencies and prints the `intent/` classification.
- `eval.ts` - `eval --slot`: loads a slot's cases and runs the skill on each
  through the harness agent. The agent works beside the case's files. It scores the results in `pipeline/` and writes the report.
- One file per command group (`loop.ts`, `check.ts`, `setup.ts`, `facts.ts`,
  ...). Each handler prints its output and sets the exit code. Some read or
  write the files their command names.
- `open-backlog.ts` - which Backlog a config selects, wired to a real or an
  injected `CommandRunner`.

To add a command, write a `Command` in its group's file. Add one line in
`registry.ts`, and put its flags in `flags.ts`.

## Entry point

`index.ts`: `main`, `findProjectRoot`, `COMMANDS`, `renderHelp`. The plugin's
`bin/work.ts` imports `main` from here.

## May import

Anything.
