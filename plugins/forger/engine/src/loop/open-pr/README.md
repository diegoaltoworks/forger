# open-pr

The engine finishes a picked ticket's open green pull request itself. It runs
`verify` and then `merge`, the steps `recover` runs, and starts no worker.

The engine first updates a branch that is behind its base with no conflict.

When `verify` refuses, a check failed, the branch conflicts or its update
failed, the worker starts with a note. The
note names the pull request and what refused it. For a failing check the note
carries the end of that check's log.
It tells the worker to rebase and fix that check first.
The worker starts on the pull request's branch, not a fresh one.

An owner's ticket gets a note only after `send-back`, with the owner's reason.
The engine never merges it, and a verdict for the head sent back does not count.

## Files

- `decide.ts` - finish the pull request, update it first, or tell the worker about it.
  An owner's ticket and another account's pull request are left alone, and what a send-back changes. Pure.
  It also names the pull request that waits for the owner.
  A ticket the owner approved ahead of time is not an owner's ticket here.
  It also cuts a log to its last lines.
  It also folds `gh pr list` into the green, unmerged ticket pull requests that `status`, `orient` and the supervisor's tick act on.
- `finish.ts` - runs the update, `verify` and `merge` through the injected ports.
- `update.ts` - reads whether the branch is behind or conflicts, updates it
  and waits for the checks of the updated head.
- `waiting.ts` - whether a run left a pushed, open pull request that is not
  failing: waiting for verify, not a failure. It also tells whether that head
  already waited, which counts towards a stall. Pure.

## May import

`../pr-checks`, `../verdict` and `../../ports` types only.
