# approval

What proves the owner's approval of a ticket that says owner reviews.

Anyone who can edit an issue can write its body. So an approval counts only
when the tracker names its author and that account may approve. A withdrawal
counts from anyone, since it can only hold a pull request back.

## Files

- `proof.ts` - the approval comment `approve` and `send-back` post, and whether
  the comments and the body's edit history prove an approval. Pure.

## May import

`../decision`, `../owner-review` and `../../ports` types only.
