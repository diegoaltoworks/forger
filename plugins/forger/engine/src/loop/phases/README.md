# phases

Where a run's time goes: `build`, `checks`, `verify` and `merge`, on the
engine's own clock.

## Files

- `split.ts` - the seconds of each phase from the moments of a run. It also
  holds the line the iteration log keeps them in. Pure.
- `marks.ts` - the file `verify` and `merge` write when they ran, one per
  iteration in the output folder. It also names the run's command log there.
- `watch.ts` - sees the ticket branch's first push and its head's checks
  concluding while the worker runs. Its caller passes the clock in.

## Entry point

`index.ts`.

## May import

`ports`, and `pr-checks`, `verify-status` and `worktree` of `loop`.
