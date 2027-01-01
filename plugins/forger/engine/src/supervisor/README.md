# supervisor

What the manager reads and decides while the loop runs: read-only facts, the
report, who may act, and the measures the refinement loop runs on.

## Files

- `facts.ts` - branch, clean tree, issue to closing PR to merge, and a PR's CI
  conclusion (folded by the loop's `pr-checks.ts`). Pure over an injected
  `CommandRunner`. Read-only commands only.
- `supervisor.ts` - orient, report and approval. Pure.
- `measure.ts` - measures from iteration logs, budgets, events and CI runs;
  rule records and upstream drafts. Pure.
- `cost.ts` - a session's cost, from the usage in its transcript and a price
  table kept as data. Unknown without a transcript. Pure.
- `parallel-measures.ts` - merges per hour by parallelism, conflicts, rework and
  the scheduling rule's verdict mix. Pure.
- `comparison.ts` - the comparison report (ADR 0012). It holds the five
  measures of a run as one JSON document, and the per-measure delta between
  two reports. Pure.
- `rework.ts` - rework inside a window of later merges, escaped defects and
  pick-versus-built mismatch over merged PRs (ADR 0013). Pure.
- `ci-use.ts` - pushes and CI runs per ticket, from the run list. Pure.
- `journey-share.ts` - the share of merged PRs that changed a journey (by its
  `paths`) against upkeep. Pure.
- `severity.ts` - the table that ranks a desk item. Pure.
- `waiting.ts` - what waits on the owner: parked issues, and Proposed ADRs with
  their stated recommendation. It builds the `desk` items, each with its
  evidence and answering commands, and holds the report period with its
  merges. Pure.
- Reads of the state record and events go through the `StateStore` port
  (ADR 0015). The option `--from branch` reads the state branch of a clone,
  with no engine on the machine. It works on `status`, `orient`, `report` and
  `measure`. Inputs that stay on the engine's machine (iteration logs,
  transcripts) are listed as not on this machine. That is never an error.
- `cycle/` - the report's cycle-time section. Pure.
- `process/` - the supervisor's tick: what `supervise` does and what it queues
  for the owner. Pure.
- `multi.ts`, `follow.ts` - several loops under one manager. Events and
  reports carry a repository tag. The follower prints each event as it lands.
  Pure over injected readers.
- `*.json` - recorded `gh` output the tests replay.

## Entry point

`index.ts`.

## May import

The core: `loop` (status, events, dirty-tree rule), `ports`.
