---
description: Update forger - move this project under its running loop, or upgrade one repository's install, settle conflicts and land it by pull request
disable-model-invocation: true
allowed-tools: Bash(*), Read, Grep, Glob
---

# Update a set-up repository

This brings the project it runs in up to date. It never waives a check
and never edits a rule. It does not start a loop that was not running. An agent
never updates another project: never add `--all`, which is for the owner to run,
and never pause, restart or change another project's loop or ask for access to it.

Every engine call below runs from the repo root as
`bun "${FORGER_PLUGIN_ROOT:-$([ -d "$HOME/.forger/engine/plugins/forger" ] && echo "$HOME/.forger/engine/plugins/forger" || echo "${CLAUDE_PLUGIN_ROOT}")}/bin/work.ts" <command>`; call it `work` here.

## 0. Is this project behind

`work install --restart --dry-run --json`. Read `behind`, `unfinished` and `blocked`.
`others` lists the other projects on the machine; each updates itself.

- `blocked` is set: report it as it stands and stop.

- `behind` is `nothing`: say everything is up to date and stop.
- `behind` is `packs` and `unfinished` is null: only packs are behind. Go to step 1.
- Otherwise: show the owner `steps` and `loops`, and any `unfinished` update.
  Ask once whether to run it. On yes, run `work install --restart`. It can take as
  long as the tickets in progress, so run it in the background. If the call ends,
  the update goes on; the same command follows it again.
  - On failure, report the step it names and stop.
  - When no row of its table says a repository holds files to settle, go to step 8.
  - In a repository that does, its loop runs again. Unless it was halted before,
    run `work halt pause --wait` there. The branch `chore/forger-update` already
    holds the upgrade: settle each path as step 4 says (run its command again if
    you need the list), then do steps 6 and 7. After the merge,
    run `work resume --not-a-defect "paused to settle an update"` for your pause.

## 1. Is it set up

No `.forger/forger.lock.json`: the repository is not set up. Point at
`/forger:setup` and stop.

## 2. Is an engine alive

`work orient --json`. When the action is `attach`, an engine is alive: stop, say
so, and say the update runs after that engine has ended. A halt is reported and
left as it is.

## 3. Is the checkout ready

`work facts --json`. When the checkout is not on the base branch or is not
clean, stop and name which.

## 4. Upgrade on a branch

Make the branch `chore/forger-update` from the base branch and run, there:
```
bun "${FORGER_PLUGIN_ROOT:-$([ -d "$HOME/.forger/engine/plugins/forger" ] && echo "$HOME/.forger/engine/plugins/forger" || echo "${CLAUDE_PLUGIN_ROOT}")}/bin/work.ts" setup --upgrade --json
```
The tool classifies each installed file by comparing the lock, the disk and the
pack: untouched files take the new version, refined files are kept, new files are
installed, and nothing is deleted. Relay the report. For each path in `review`:
a `conflict` has the pack's version beside it as `<file>.upstream` - show the
difference and ask the owner whether to merge, keep theirs or take the pack's;
a `removed` or `deleted` file only needs mentioning. Once the owner has decided,
put the chosen content in `<file>` and run `work setup --resolved <path>`. It records
the pack's version in the lock and removes the `.upstream` file. A `.upstream` file
deleted by hand leaves the old version in the lock, and the conflict comes back.
Do not decide a conflict yourself.

## 5. Nothing written

When the upgrade wrote nothing: say the install is up to date, return to the base
branch, delete the branch, and go to step 8.

## 6. Check

`work check --json`. Relay each failing check, with `check <name>` as the way to
see its detail; a `checks_error` means the checks could not run, which is not a
pass. A check that fails because of a file the owner's project refined is the
owner's to settle.

## 7. Land it

Commit what `git status --short` lists, push the branch, and open a pull request
whose body has an `## Acceptance` heading with one checkbox item:

```
## Acceptance

- [ ] `bun "${FORGER_PLUGIN_ROOT:-$([ -d "$HOME/.forger/engine/plugins/forger" ] && echo "$HOME/.forger/engine/plugins/forger" || echo "${CLAUDE_PLUGIN_ROOT}")}/bin/work.ts" check` exits 0
```
Run `work verify --pr <n>`, then `work merge --pr <n>`. The base branch is never
pushed to. When `verify` does not pass, stop and report its verdict.

## 8. Report

In plain words: what was written, kept and decided, the pull request, the result
of `check`. When no loop runs, say that `/forger:work` starts one.
