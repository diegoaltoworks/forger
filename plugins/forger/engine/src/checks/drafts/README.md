# drafts

`check drafts <file>`: the drafted tickets a document holds under
`## Drafted tickets`, in the shape the loop can file. It also refuses a draft
with the title of an open ticket named under `## Open from the last review`;
the caller says which of those are open.

## Files

- `parse.ts` - the shape, its parser and what is wrong with a draft. Pure. The
  caller hands in the rule for a checkable criterion.

## Entry point

`index.ts`.

## May import

Nothing.
