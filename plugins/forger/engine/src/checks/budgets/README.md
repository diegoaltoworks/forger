# checks/budgets

`check budgets`: any number a project's command prints, held by a ratchet. A
number worse than its recorded one is a finding; `--update` only moves a
recorded number the good way.

A budget with `members` is a set. `members` prints the population, one key per
line, and `command` prints one `key number` line per member. The baseline holds
each member as `<name>/<key>` and their sum as `<name>/total`. A listed member with
no number is a finding. The total covers every listed member, and is not judged
while one has no number. A member that is no longer listed leaves the record and
takes its number out of the total. The guards check uses `listMembers` to tell that
removal from a loosening.

## Files

- `budgets.ts` - the config, the baseline, the measurement parse and the
  verdicts. Pure.
- `run.ts` - runs each budget's command through the injected command function and
  reads or writes the baseline. Touches the world.

## Entry point

`index.ts`.

## May import

The core: `../waivers`, `../gaps`, `config`, `ports`.
