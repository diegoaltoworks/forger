# process

The supervisor: when `supervise` runs a loop's tick, and what the tick decides. It takes only
the steps the approval table allows the supervisor, and queues the rest for the
owner.

## Files

- `tick.ts` - turns a loop's facts into engine steps and queued items. It also
  says what a failed step leaves behind, and prints the result. Pure.
- `guard.ts` - the restart guard, counted from the loop's events. Pure.
- `tell.ts` - which queued items the owner has not been told, from the loop's
  events. It sends the urgent ones at once and the rest as a digest. Pure over
  injected channels.
- `resumed.ts` - whether the last halt ended with nobody told, and the line that
  says so on the loop's issue. Pure over the injected channel.
- `run.ts` - the long-running supervisor: the leases, the wake on an event and
  the interval. Pure over injected loops, clock and sleep.
- `holder.ts` - which supervisor holds a loop, from its lease, and what `orient`
  and `status` warn about it. Pure.
- `unit.ts` - the service definition or container command that keeps the
  supervisor alive. Pure.

## Entry point

`index.ts`.

## May import

`loop`, `ports` (types), and `supervisor` of the folder above.
