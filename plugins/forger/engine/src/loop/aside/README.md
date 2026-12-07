# aside

A worker's stop sets its ticket aside and the loop goes on (ADR 0020).

## Files

- `track.ts` - keeps the tickets set aside in this run. It counts those with a
  shared cause in a row and halts the loop at `limits.maxSetAside`. It gives
  the tickets and footprints the next pick must skip. Pure.
- `kind.ts` - whether a set-aside is the ticket's own or a shared cause. Pure.
- `resolved.ts` - whether the tickets a set-aside halt names have changed or
  merged since, for `recover`. Pure.
- `answered.ts` - the `answered` event `decide` records, and which tickets set
  aside it releases. Pure.
- `reasons.ts` - reads the reason for each ticket set aside from the events.
  It builds the comment and the commands that return an answered ticket to the
  Backlog. Pure.
- `hand-over.ts` - labels the issue `needs-human` and posts the reason through
  the injected command port. It returns the problems it met and does not throw.
