# spend

The most a loop may spend in a UTC day (`limits.dailyBudget`).

## Files

- `ledger.ts` - the day's spend from the `spend_started` and `spend_settled`
  events, and whether the next run fits. Pure.
- `meter.ts` - wraps an `AgentRunner` so each run writes those two events. The
  caller gives the cost of a session.

`../runner.ts` asks before a pick and waits for the next day.

## Entry point

`index.ts`.

## May import

The core: `ports`, and the event and worker environment files of `loop/`.
