# approval

Who may approve a ticket that says owner reviews, and who may start work from an
issue.

Anyone who can edit an issue can write its body. So an approval counts only
when the tracker names its author and that account may approve. A withdrawal
counts from anyone, since it can only hold a pull request back.

## Files

- `proof.ts` - the approval comment `approve` and `send-back` post, and whether
  the comments and the body's edit history prove an approval. Pure.
- `start.ts` - whether an issue gets `start`, `reply` or `ignore`, from who
  opened, changed and approved it. Pure.
- `intake.ts` - what `intake` does with an issue. It holds the words that approve it.
  It says which edits count as changes, and whether forger has to answer. Pure.

## May import

`../decision`, `../owner-review`, `../../config`, and the types of `../../ports`.
