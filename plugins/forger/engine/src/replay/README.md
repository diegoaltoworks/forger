# replay

Turns a stored set of owner requests into issues filed in order, so two forger versions can be run against the same work. It also offers each bad merge to the merge decision, so that the refusals have a proof that runs by itself.

## Files

- `replay.ts` - the pure part. Reads the requests file, checks it, plans the issues in filing order and renders each body with its `Blocked by` section. No I/O.
- `run.ts` - `fileReplay`. Files the plan through an injected `CommandRunner` and links each blocker natively.

- `refusals.ts` - `replayRefusals`. Builds each bad merge as data and asks `mergePr`, with the gates `merge` builds, for its answer. It writes only to a temporary folder.

A request may only wait on one earlier in the set, so the order is always a valid filing order.

## Entry point

`index.ts`.

## May import

`backlog` (linking blockers), `loop` (the merge decision), `tracker`, `ports`.
