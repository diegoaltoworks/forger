# process

The supervisor: what one tick of `supervise` decides for a loop. It takes only
the steps the approval table allows the supervisor, and queues the rest for the
owner.

## Files

- `tick.ts` - turns a loop's facts into engine steps and queued items. It also
  says what a failed step leaves behind, and prints the result. Pure.

## Entry point

`index.ts`.

## May import

`loop`, and `supervisor` of the folder above.
