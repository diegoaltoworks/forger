# Testing opinions

What the testing pack holds, and why. A rule marked "check" is enforced by
`check tests` or `check coverage`; the rest are judgement, kept by whoever
writes the code.

## Tables for the pure core

Decisions are pure functions, so they are tested by tables: a list of inputs
and the output each must give. A new case is one more row, and a failing row
names the input that broke. Reach for a mock only at an edge.

## Fixtures for adapters

An adapter (git, a tracker, a browser, a model) is tested on recorded real
output saved as a fixture, so the test proves the parser handles what the
service really says. A unit test never calls the live service.

## A fix lands with the test that failed before it (check: testing.fix-with-test)

A bug that returns was fixed without a test. `check tests` fails a branch whose
commits include a `fix:` subject unless the diff also adds or changes a file
matching `test_paths` in `.forger/testing.json`. Write the failing test first,
see it fail for the right reason, then fix.

## A guard finds its cases by scanning (rule: testing.guard-finds-its-cases)

A test that guards against a regression finds its cases by scanning the source
for the pattern: every call of the function, every file of the kind. It never
reads them from a list of today's files, because the defect comes back through
the path the list does not name, and the guard passes. Show the guard failing on
the code before the fix, so it is known to catch the pattern and not a snapshot.

## Unit tests stay off the network (check: testing.no-network)

A unit test that reaches the network or spawns a process is slow, flaky and
hides the seam it should have. `check tests` flags a test file that imports one
of `network_modules`, and one that calls a runtime function listed in
`runtime_calls` (the runtime's own spawn, serve and the global fetch), which no
import shows. Tests under `integration_paths` are exempt, so a slow test has a
home that is named. A unit test that must wait on time takes the clock as an
argument. Rewrite the lists to match your tree; a project that lists no
`runtime_calls` gets the import rule alone.

## Tests are named for behaviour

`rejects a lockfile that would change` outlives a refactor; `test parseLock`
does not. The name is the sentence a failing run prints.

## Coverage never goes down (check: testing.coverage-ratchet)

`check coverage` compares the line coverage of the lcov report the test command
writes (`coverage_report`) with the generated baseline file
(`coverage_baseline`) and fails on a drop. `check coverage --update` raises the
baseline when coverage has risen and never lowers it; commit the raised file
with the work that earned it. The report must exist before the check can run: make the gates write it (for
example `bun test --coverage --coverage-reporter=lcov`, or the pytest, vitest
and jest equivalents), and `setup` says when it is missing. The number lives only in that generated file,
never in a doc. A drop that is deliberate is a recorded waiver, not an edited
baseline.

The check counts only files inside the repository: a report entry whose path
lies outside it, such as a temporary file a test wrote, is ignored. It holds
function coverage (`FNF`, `FNH`) with the same ratchet, in the same baseline
file. Branch coverage is not measured, because the lcov report carries none.

Two flags say where the gaps are. `check coverage --uncovered PATH` prints one
number: the uncovered lines plus the functions never called, over the files
under PATH. `check coverage --files` lists each file below full coverage with
its line and function counts.

`.forger/testing.json` may carry `coverage_floor`, `{"lines": N, "functions": N}`
in percent, that every counted file must reach; below it the check fails and
names the files, which an average cannot do. It may also carry
`coverage_exclude`, a list of `{"path", "reason"}`: an entry with no reason is
an error, and the excluded files are listed on every run. With neither key the
check behaves as before.

## Any other number is held too (check: testing.budget-ratchet)

`.forger/budgets.json` lists `{name, command, direction}` entries. `command`
prints one number on its last line (an artifact size, a start time, a count of
open type errors); `direction` is `down` when smaller is better and `up` when
larger is. `check budgets` runs each command and fails on a number worse than
the one in `.forger/budgets-baseline.json`, on output that is not a number and
on a command that fails. A budget with no recorded number is a gap: run
`check budgets --update`, which records new and better numbers and refuses a
worse one. The baseline is a guard file: `check guards` fails a diff that
moves a number the loose way.

A cost that grows one entry point at a time needs a set, one number per member:
database round trips per server entry point, requests per screen load, bytes per
route. A set adds `members`, a command that prints one member key per line, read
from the source and never written by hand. Its `command` prints one `key number`
line for each member it measured. `example_set` in the sample shows the shape;
move it into `budgets` with your own commands.

- The baseline records each member as `<name>/<key>` and their sum as
  `<name>/total`.
- A member worse than its record fails, and so does a member with no
  measurement, a line that is not a key and a number, or an empty member list.
- A new member with no record is a gap. It still counts in the total, so growth
  spread over new members fails. `--update` never raises a total: the owner
  decides such a raise, and the baseline is then edited by hand.
- `--update` drops a member that `members` no longer lists, takes its number out
  of the total and reports it. `check guards` allows that removal.
