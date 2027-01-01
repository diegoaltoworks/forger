# engine-check

When a criterion only says a `forger check` command passes, `verify` runs that
command in the pull request's copy. The exit code decides the criterion, unless
the check's input report is not written yet and the verifier judges it.

## Files

- `parse.ts` - which criteria name such a command. Pure and strict: a ticket's
  text reaches a shell through it.
- `run.ts` - runs it through the copy's command port and reads the exit code. A
  command that cannot run is `cannot_tell` over `infra`, with the reason.

## Entry point

`index.ts`.

## May import

`copy-command/`, `verdict.ts`, `worktree.ts`, `checks/`.
