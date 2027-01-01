# verify-progress

The judgements of a `verify` attempt that has not given a verdict, so that the
next attempt on the same head judges only the rest.

The verifier reports each judgement with `verify-note`. The command holds it to
the rules of a final verdict, checking its evidence against the copy and the
command log. Kept judgements belong to one head. The next attempt judges a `cannot_tell`
over the environment again, and a criterion whose text changed. An attempt that
gives a usable verdict drops them. The engine holds judgements that come back
from a container to the rules again, then keeps them.

## Files

- `judgements.ts` - the rules and the lines of the verifier's input. Pure.
- `store.ts` - the file of a head, beside the verdict records.

## Entry point

`index.ts`.

## May import

`verdict.ts`.
