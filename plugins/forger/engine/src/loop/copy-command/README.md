# copy-command

Runs a pull request's own setup or gates in its copy, for `verify`.
It goes through the sandbox port, so a container sandbox keeps that code away from the engine's credentials.

## Files

- `run.ts` - runs it through the sandbox port, or on the host when `verify` has no sandbox.

## Entry point

`index.ts`.

## May import

`worktree.ts`.
