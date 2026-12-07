# cycle

The cycle-time section of `report`. It gives run length, the median of each
phase, the share of runs that ended at their deadline and the commands one run
repeated.

## Files

- `time.ts` - the numbers and their report lines, from the iteration records and
  each run's command log. Pure.

## Entry point

`index.ts`.

## May import

`loop`, and `measure` and `waiting` of `supervisor`.
