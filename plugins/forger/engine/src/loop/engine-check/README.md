# engine-check

A criterion that only says a `forger check` command passes is decided by
`verify` from its own run of it in the pull request's copy. The verifier model
is not asked.

## Files

- `parse.ts` - which criteria name such a command. Pure and strict: a ticket's
  text reaches a shell through it.
- `run.ts` - runs it through the copy's command port and reads the exit code. A
  command that cannot run is `cannot_tell` over `infra`, with the reason.

## Entry point

`index.ts`.

## May import

`copy-command/`, `verdict.ts`, `worktree.ts`.
