# ticket-size

What `check ticket` and the engine's pre-pick refusal can tell from a ticket's
text and the tree before a worker is spent on it.

## Files

- `count.ts` - a warning, never a problem, for a ticket with more criteria than
  `criteria.max_count`, pure.
- `problems.ts` - three problems, pure. A criterion names a path that is
  not in the tree and that the ticket does not create. A criterion only holds
  after the merge. `effort:large` has no `Not split:` entry.
- `reach.ts` - a guard's declared `Reach:` search. A command that is not a
  read-only file listing never runs, and refuses the ticket. A file it prints that the
  ticket does not name is a problem. A scanning test with no reach is a warning.
- `tree.ts` - whether a path is in the checkout or ignored by it, through an
  injected `CommandRunner`.

## May import

The core `ports` and `../verdict`.
