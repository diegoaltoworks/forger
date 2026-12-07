# split

Turns the parts a decline named (`decline --part`) into draft tickets.

## Files

- `draft.ts` - the parts the latest decline of a ticket named. Also a draft's
  body and the parts that still have no draft. Pure.
- `file.ts` - files the unfiled drafts through the `Tracker`, with no label.

## Entry point

`index.ts`.

## May import

The core: `ports`, and `decline` and `events` of `loop`.
