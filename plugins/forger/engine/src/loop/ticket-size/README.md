# ticket-size

What `check ticket` and the engine's pre-pick refusal can tell from a ticket's
text and the tree before a worker is spent on it.

## Files

- `problems.ts` - the three problems, pure. A criterion names a path that is
  not in the tree and that the ticket does not create. A criterion only holds
  after the merge. `effort:large` has no `Not split:` entry.
- `tree.ts` - whether a path is in the checkout or ignored by it, through an
  injected `CommandRunner`.

## May import

The core `ports` and `../verdict`.
