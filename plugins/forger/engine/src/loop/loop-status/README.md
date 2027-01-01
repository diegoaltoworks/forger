# loop-status

What the pinned loop issue shows in its body (ADR 0015).

## Files

- `body.ts` - the text, from the state, the events and the time of the next
  check. It also finds the last merge. Pure.
- `link.ts` - the text that links a ticket on the loop's tracker. Pure.
- `publisher.ts` - writes a text only when it changed, and at most once a
  minute. It writes a change inside the minute when the minute ends. Pure over
  an injected clock, sleep and write.
- `status.ts` - `LoopStatus`. `../runner.ts` tells it about each run, each merge
  and an idle loop.

## Entry point

`index.ts`.

## May import

`config`, `ports`, and the state, event and halt files of `loop/`.
