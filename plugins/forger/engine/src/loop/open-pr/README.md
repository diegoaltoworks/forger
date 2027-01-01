# open-pr

The engine finishes a ticket's open green pull request itself. It runs
`verify` and then `merge`, the steps `recover` runs.

It does so after the worker that opened the pull request exits, and before a
later worker starts.

After a worker, checks that are still running leave the pull request to a later
iteration. A refusal is a fix round: the next worker starts with the note below.
When the rounds are spent, the ticket goes to the owner.
Failed checks that GitHub never started are no refusal: `ci-start` finds them, and the
engine sets the ticket aside for CI.

The engine first updates a branch that is behind its base with no conflict.

When `verify` refuses, a check failed, the branch conflicts or its update
failed, the worker starts with a note. The
note names the pull request and what refused it. For a failing check the note
carries the end of that check's log.
It tells the worker to rebase and fix that check first.
The worker starts on the pull request's branch, not a fresh one.

The engine verifies an owner's ticket. That ticket gets a note only after `send-back`, with the owner's reason.
The engine never merges it, and a verdict for the head sent back does not count.

Until a worker pushes another head, the supervisor does not verify or merge a sent-back pull request.
`merge` refuses it and adds no label.

## Files

- `decide.ts` - finish the pull request, update it first, or tell the worker about it.
  It leaves another account's pull request alone and only verifies an owner's ticket.
  It also says what a send-back changes. Pure.
  It also names the pull request that waits for the owner.
  A ticket the owner approved ahead of time is not an owner's ticket here.
  It also cuts a log to its last lines.
  It also folds `gh pr list` into the green, unmerged ticket pull requests that `status`, `orient` and the supervisor's tick act on.
- `finish.ts` - runs the update, `verify` and `merge` through the injected ports.
- `rounds.ts` - which fix round a refusal is, counted from the events, and whether
  the rounds are spent. Pure.
- `update.ts` - reads whether the branch is behind or conflicts, updates it
  and waits for the checks of the updated head.
- `waiting.ts` - whether a run left a pushed, open pull request that is not
  failing: waiting for verify, not a failure. It also tells whether that head
  already waited, which counts towards a stall. Pure.

## May import

`../pr-checks`, `../verdict` and `../../ports` types only.
