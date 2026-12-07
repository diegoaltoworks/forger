# open-pr

The engine finishes a picked ticket's open green pull request itself. It runs
`verify` and then `merge`, the steps `recover` runs, and starts no worker.

When `verify` refuses or a check failed, the worker starts with a note. The
note names the pull request and what refused it.

## Files

- `decide.ts` - finish the pull request, or tell the worker about it.
  An owner's ticket and another account's pull request are left alone. Pure.
- `finish.ts` - runs `verify` then `merge` through the injected ports.
- `waiting.ts` - whether a run left a pushed, open pull request that is not
  failing: waiting for verify, not a failure. Pure.

## May import

`../pr-checks` and `../verdict` types only.
