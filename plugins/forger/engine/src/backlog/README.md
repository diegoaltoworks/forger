# backlog

What the loop works on, in what order. `Backlog` is the interface the loop
reads; a tracker is an adapter behind it.

## Files

- `backlog.ts` - the `Backlog` interface and the pure selection: workable
  tickets, the next pick, the model tier. Pure.
- `blocked-by.ts` - the issue numbers under a ticket's `Blocked by` heading,
  and where they disagree with the native blocked-by. Pure. It also names the
  closed issues that hold tickets.
- `outside-prs.ts` - open pull requests the loop did not open, and which tickets
  they hold back. Also the loop's merged ones whose ticket is open. Pure.
- `link-blockers.ts` - links those numbers as native blocked-by. A number naming no issue is reported, not linked. It goes through the
  `Tracker` handed in; the queries live in `tracker/`.
- `schedule.ts` - which tickets may run together. It reads the Knock-on
  footprint and the folder map. Then `schedule` rules on a pair. Then `pick`
  works over the ordered candidates (ADR 0011). Pure, no I/O.
- `footprint/` - what a ticket with no footprint costs, and why a worker slot is
  free. See its README.
- `github-backlog.ts` - GitHub Issues as a Backlog, through an injected
  `CapturingRunner`. Pure over it. A second query fetches the whole blocker
  list of a ticket the first query cut short. When handed upkeep it also links a
  body's Blocked by that is not linked natively.
- `jira/` - a Jira Cloud project as a Backlog. See its README.
- `graphql-cost.ts` - a GraphQL query's rate-limit cost. Pure.
- `file-backlog.ts` - `backlog.json` as a Backlog. Reads the file.
- `*.json`, `*.stderr` - recorded `gh` output the tests replay.

## Entry point

`index.ts`. Which Backlog a config selects is decided in `cli/open-backlog.ts`.

## May import

The core: `config`, `loop` (rate-limit errors), `ports`.
