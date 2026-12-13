# The engine

How the engine decides a run's outcome, recovers and stops. The commands are in
[`commands.md`](commands.md).

## How the engine runs

Each run's outcome is decided from git, not from the worker's exit code or its
own completion signal: the worker's own PR merged or a commit it made is on the
remote base branch (merged), its branch is on the remote (pushed), or neither.
The base branch moving for another reason is no merge of the run, and a run that
did not merge keeps the stop or the decline it ended with. A run that merged and
then timed out is a success; a merge whose PR checks had failed or not finished
is `merged-red`, never a success, and halts the loop naming the PR and the
failing check; a run that claimed completion and merged nothing is a failure; a
ticket the backlog reads `completed` with nothing merged halts the loop for
recovery. The ticket a run is held to is the one the worker took,
read from its branch, which the log names when it differs from the engine's
pick.

A worker's `stop`, plain or `stop conflict`, sets its ticket aside and does not
halt: the issue is labelled `needs-human` with the reason commented, a
`set_aside` event is recorded and the next pick skips tickets that share a
footprint with it. Each set-aside has a kind. `ticket`: the ticket is too large or
unclear, a criterion needs a decision, `verify` reached no pass, or an outside pull
request holds it. `shared`: credentials, network, a red base branch, gates failing
on an untouched tree, an engine refusal, and any reason the engine cannot place.
`limits.maxSetAside` set-asides for a shared cause in a row
with no merge into the base between them halt the loop, and the halt lists each
ticket, reason and kind; a `ticket` set-aside is handed to the owner, does not count
towards the stall limit and, with nothing left workable, ends the run as
`blocked_on_owner`. Any merge into the base, by the loop or by hand, resets the
count, and a decline counts in the run of declines only. `decide` on a ticket set
aside records an `answered` event; before each pick the engine reads the events
and stops avoiding every ticket answered since it was set aside, so it does not
end as nothing workable while one waits to be taken again.

A run that exits non-zero with an authentication, billing, network or sandbox-limit error is
an infrastructure error, not a worker failure: the loop halts at once with the
reason and the failure counter is left alone. A tracker read refused by
GitHub's rate limit is one too, naming the limit and its reset time (from
`gh api rate_limit`); the engine waits for the reset and carries on, never
charging the wait to a ticket. A ticket with more blockers than the backlog query's page has
its whole blocker list read by a second query for that ticket; a list that cannot be read in
full fails the read and names the ticket, never reading as a shorter one. `resume` requires `--cause <issue>` (with a GitHub tracker the issue must exist)
or `--not-a-defect "<why>"`; with neither it exits non-zero and clears nothing.
It clears the HALT and zeroes the failure and stall counters, so the first run
after a fix starts clean, and the first run after any start is never counted as
a stall. The failure is not lost: `halt_cleared` records the last error beside
the `cause` or `not_a_defect`, and both are null when the halt label was removed
by hand. `measure` counts clears with a cause, as not a defect and with no
reason; `report` lists each uncaused clear under waiting on you.

`measure` counts a run as covered when the events file holds a record of it of any kind, but counts owner interventions by terminal events only. When a run has no record the count is unknown: `measure --report` writes `owner_interventions` as `{total: null, by_event: {}, unknown_reason}`, and `measure --diff` gives a null delta for the total.

`measure --json` also reports `worker_denials` as `{total, by_rule, by_ticket}`: the `worker_denied` events of the runs in the period, the rule being the reason's text before its first colon. It is null, and the readable line says `unknown` with the reason, when the events file does not cover the period. The comparison report does not carry it.

The engine records at each pick where the worker's commands come from, in the `commands` field of the `picked` event: `engine` when the harness loads the plugin from the engine's root for the session, or every command file `setup` installs for it is in the project and equal to what this engine's `setup` would write; `other` when one is missing or differs. An event written by an earlier engine has no field. `measure --json` reports `worker_commands` as `{from_engine, other_tickets, not_recorded}`, the last being runs with no `picked` event or one without `commands`; the readable output prints one line for it. `measure --report` prints no report and exits 1, naming the tickets, when a run in the period had `other`; otherwise the report carries `worker_commands` as `{from_engine, not_recorded}`. A run with no record is never counted under `from_engine`.

`verify` and `merge` refuse a worker running them from another engine than the one that started it, and refuse a changed engine checkout; see [Verifying a PR](#verifying-a-pr). The loop halts on `engine_changed` and sets no ticket aside.

A failed gate is run once more on the same head by `verify`; a pass records a
`flaky_gate` event (the check and the failed tests in `reason`) and files one
`flaky-gate` ticket, and `report` lists the flaky gates of the run.

One engine works a repo at a time. `run` writes its pid to the lock file and
refuses to start while that pid is alive; a lock whose pid is dead is taken
over. If the previous engine died mid-iteration, the new one first closes that
iteration out, deciding its outcome from git as for any run, and only then
picks a ticket, so a ticket is not re-run blindly. Each terminal event
(completed, halted, stalled, timed out, too many failures, engine gone, stopped
by a termination signal) appends one JSON line to the event file, and `status --json` reports the engine, halt,
counters, current ticket and next pick, so a manager reads files and commands
rather than human text.

Each merged ticket appends a `merged` event. When a project has the structure
pack, the engine then counts the merges since the last `structure_review_filed`
event and the entries in the structure baseline. Reaching `review.every_merged`
merges, or having more than `review.warnings_over` entries, files one
whole-repo structure review from `.forger/templates/structure-review.md`, labelled
`structure-review` and with the intake label, and appends a
`structure_review_filed` event whose reason says which trigger fired. While an
issue labelled `structure-review` is open no second one is filed, and a
threshold of `0` turns its trigger off. Filing is the `file_tickets` action,
which needs no approval.

A review is also held while a ticket named by the last `structure_tickets_filed`
event is open: the engine logs why and appends one `structure_review_held` event
naming those tickets. The hold ends when they close, or when the merges since the
last review reach twice `review.every_merged`; with that trigger off, only when
they close. A review filed with such tickets still open lists them in its body
under `## Open from the last review`, and `check drafts` refuses a draft with the
title of an open ticket the review document names under that heading.

When a ticket labelled `structure-review` merges, the engine reads
`docs/review-code-structure.md` on the base branch and files each draft under
`## Drafted tickets` (the shape `check drafts` holds) as a queued ticket, in
phase order, blocked by the drafts it names and by every ticket of the phase
before it. A ticket gets the intake label only after its blockers are linked.
The `structure_tickets_filed` event names the review, lists the tickets in
`filed` and says in its reason what happened, including a filing that stopped
part way; a review is filed from once. This is the `file_structure_tickets`
action, done alone and reported.

The safety pack has a second periodic review of the same shape, the access
review. When `access_review.every_merged` in `.forger/safety.json` is above `0`
(absent or `0` is off, and off is the default) and that many tickets have merged
since the last `access_review_filed` event, the engine files one issue from
`.forger/templates/access-review.md`, labelled `access-review` and with the
intake label, and records `access_review_filed`. While an issue labelled
`access-review` is open no second one is filed. Each kind keeps its own count.

A ticket's `## Probe` section lists commands, each with its expected result in
the forms of acceptance criteria. Before a worker starts, the engine runs each
on the host in the directory the worker would start in, with the run's timeout
and no model, and stops at the first that fails. When all hold, their output
goes into the worker's prompt. When one fails, no worker starts: the engine
labels the issue `needs-human`, comments the command with the expected and the
actual result, takes it off the Backlog, records a `probe_failed` event and
picks the next ticket. A failed probe is neither a worker failure nor a stall,
and it halts nothing.

The loop stops when the backlog empties, a HALT file appears, it stalls (nothing
merged for `maxStallIterations` runs in a row), or it hits
`maxConsecutiveFailures`.


## Verifying a PR

`verify` and `merge` look at the engine they were loaded from before anything else. When its source is in a git
work tree and has an uncommitted change (a changed tracked file, or a new file git does not ignore), they look again every few seconds while it has
one, up to `limits.engineChangedWaitSeconds`, and go on as if they had found none when the changes go within the wait.
When the changes outlast it they refuse with
exit 1: no verdict, no status, no merge, and an `engine_changed` event naming the paths. A verdict or a merge from a
changed engine does not count. The cause is the engine's checkout, not the ticket: an iteration whose ticket has an `engine_changed` event halts the
loop with the command and the paths in the reason, counts no failure, stall or decline, sets no ticket aside and drops
any decline the worker recorded. The ticket keeps its label and its open PR, and the run after the resume picks it
again. An engine outside a git work tree, as a plugin installed as a plain copy is, is judged by content: the loop records a hash of the engine's files in its state once, at start, and the guard compares the files with it. A difference counts as a change, and so does a missing hash, because an engine that cannot be checked is treated as changed. A git checkout is judged as above.

Before that look, `verify` and `merge` check which engine they run from. A worker whose `FORGER_PLUGIN_ROOT` names another engine than the one running the command (links resolved) is refused with exit 1: no verdict, no status, no merge and no tracker call. The refusal prints the same command through the engine that started the worker, and is recorded as a `worker_denied` event under the rule `other-engine`. It halts nothing and declines nothing: the worker runs the printed command. A session with no worker role is never refused by it.

`verify --pr <n> --json` runs an independent check of a PR against its ticket
(ADR 0010). It builds the verifier's input from the ticket's acceptance
criteria, the diff against the base and the gate result for the PR head, and
nothing else: never the worker's transcript, the PR body or the commit
messages. The verifier runs through the same agent seam as a worker, in a
writable, throwaway copy of the head, on the `verifier` tier of the config.
Before the model starts, the engine installs dependencies in that copy: the
`verify.setup` command if the config has one, otherwise the install step of
`gates`, otherwise the frozen install for the lockfile at the root of the copy; an
empty `verify.setup` turns setup off, and the verdict record names the command that ran
and where it came from. When none of the three gives a command, no setup
runs: the prompt says the copy has no dependencies, and `verify` warns on stderr.
The setup, and the gates on a repository without CI, are the pull request's own
code, so they run through the configured sandbox, as
[safety](safety.md#a-pull-requests-code-runs-in-the-sandbox) tells.
The model can then run the tests and the gates itself. A setup that
fails is reported as an infrastructure error and records no verdict, so it is
never mistaken for `cannot_tell` on a criterion. The engine never pushes or
changes the PR from the verifier, and the copy is removed afterwards. That tier
defaults to one other than the default worker tier where `model_by_priority`
has one, so the verifier does not share the worker's blind spots.

Wherever the engine reads a PR's checks, a check that ran more than once on the
head counts by the run that started last, so a superseded cancelled run fails
nothing. A check is a job of one workflow, and a run with no start time always
counts.

`verify` does not wait for the head's checks before it starts the verifier, so
it can be run as soon as the PR is open. Every criterion that does not need the
checks is judged at once. The kinds that do, "Gates green" and the commands
of `verify.ci_proves`, are decided at the end: the engine waits for unfinished
checks there, up to `--timeout`. A criterion whose checks are still unfinished
at that limit is `cannot_tell` with `missing: pending`, so the verdict is no
pass. The verdict is for the head `verify` started on. Once the PR has moved to
another head, the new head's checks decide nothing in it.

The criterion "Gates green" is not put to the model. The engine decides it from
the CI checks on the head, leaving out `forger/verify`, the verdict's own
status: every check successful is `met` with `ci` evidence naming the checks,
and a failure is `not_met` naming the failing checks. Trailing words such as "including the e2e job" name checks
that must be among the successes. A repository with no CI runs the configured
`gates` command in the verifier's copy and decides from its exit code. The
verifier's input lists the criterion as decided by the engine.

A failed check is run once more on the same head, with no change, to name the
cause. The engine starts the failed jobs again, waits as it waits for pending
checks and decides from the result. A pass is a flaky gate: the criterion is
`met` by the passing run, a `flaky_gate` event names the check and the failed
tests the job's log names, and one ticket is filed to make the test
deterministic (a later sighting of the same check comments on the open ticket).
A second failure, a rerun that cannot be started, or a head whose failed check
was already rerun leaves the criterion `not_met`. A red check is never waved
through, and a repository with no CI reruns a failing `gates` command once in
the verifier's copy under the same rules.

A project can say which of its CI checks prove a command, in
`verify.ci_proves`. A criterion that only says such a command succeeds is
recorded `met` from the checks of the exact head when every named check
succeeded, with `ci` evidence naming them, and the verifier is told not to run
it. The verdict record lists each one under `fromChecks`, and the printed
verdict and a hand-over comment name the checks. While a named check can still
succeed, because it is running or has yet to report on an unfinished head, the
criterion waits for it with "Gates green". When a named check is missing from
finished checks, skipped or failed, the criterion is run in the copy as any
other command. `--timeout 0` waits for nothing and runs it at once. Nothing is
inferred from a check's name.

When the PR changes images under `docs/screenshots/`, the verifier opens each
one and checks it against the ticket's "UI states" section and any criterion
about what is visible. Each state is an entry in the verdict, judged from the
image and cited as evidence of kind `screenshot`. A state the ticket names while
the PR changes no screenshot is recorded `cannot_tell` without asking the
verifier, and a `met` on a state with no resolving screenshot is demoted to
`cannot_tell`, so a defect the image shows (a banner with no filter active) is
`not_met` and blocks the merge.

The engine does not take a `met` on the verifier's word. The verifier runs the
commands it cites through `run-logged`, which appends each command with its exit
code and output to a log the engine owns. It clears the variables under which a
test tool prints failures only, so a passed test shows in the log. Output past the log's limit is cut, but every test result line is kept and the record says `truncated`; a demoted test citation says so when a run it cites was cut, or, when it names no
run, when any record was cut. Every
citation is then checked against what the engine recorded in the copy: a `file`
exists and the line is within it, a `test` appears in a recorded run and passed
(the run's result lines are read in these forms: bun's `(pass) name`, TAP's `ok N - name`, a vitest line per test and a Playwright `list` line, colour codes removed; a vitest file line names no test, and a skipped test never counts; cited as the run reported it, or as `describe > test` with the enclosing
describes in order and the last part the test's own name), a `command` is in the
log with exit 0 (matched on the folder it ran in and its shell words, so a leading
`cd <folder> &&`, a `sh -c` or `bash -c` wrapper and the style of quoting do not
matter; `run-logged` records the folder relative to the copy, a `cd` into the copy
by its absolute path is read the same way, and one that leads outside the copy matches nothing), a `screenshot` exists under `docs/screenshots/`. A `met` with a
citation that does not check out becomes `cannot_tell`, and the verifier is asked
once more about those criteria with the failed citations named. Every
`cannot_tell` carries `missing`, one of `no_state`, `no_test`, `no_data`,
`infra`, `ambiguous_criterion` (the engine itself also uses `pending`); an answer without it is rejected. The handover
comment and the manager's report name it, so the owner sees what to supply.

The output is validated by the verdict validator. Valid output is recorded as
judged, an unconfirmed `met` demoted to `cannot_tell`; output that cannot be
read, or breaks the validator's rules, is recorded `cannot_tell` for every
criterion. The record sits in `verdicts/` keyed by the PR and its head commit,
so a later push leaves it stale. The command exits 1 unless every criterion is met.

An attempt can end without a verdict, at its time limit for example. The
verifier therefore reports each judgement as it reaches it, with
`verify-note --criterion <id> --result met|not_met|cannot_tell --evidence <kind>:<ref>`.
The judgement is held to the rules above at that moment, so a cited command
that was not run is not kept. Kept judgements sit in `verdicts/` for the head
being verified. The next attempt on that head lists them with their results and
evidence, asks the verifier only for the rest, and builds the verdict from both.
A `cannot_tell` for `infra` and a criterion whose text changed are judged again.
A new head starts with none, and an attempt that gives a usable verdict drops
them. Only the verifier's session can add one: `verify` names the run in its
environment, `verify-note` refuses without it, the worker's hook refuses the
call from any other session, and `run-logged` keeps the name away from the code
under test.

On a GitHub tracker `verify` also publishes the verdict as the commit status
`forger/verify` on the PR head: `success` for a pass, `failure` for a block or
an unclear verdict, with the decision as its description. The verifier's own
gate input leaves that status out, so it never judges its previous verdict. A
status is bound to the commit, so a push after a pass leaves the new head
without one until `verify` runs again. `setup` adds `forger/verify` to the base
branch's required checks: a branch with other required checks keeps them, and an
unprotected one gets a protection that requires only this check and applies to
administrators, since a worker usually holds the owner's token. GitHub then
refuses a merge that skipped `verify`, rather than the engine finding it after
the code reached the base branch. When the token cannot change the protection,
`setup` says so and the owner adds the check by hand; `orient` reports a base
branch that does not require it.

`merge` lands only the commit the verdict was read for: it passes that head
commit to the merge (`--match-head-commit`), so GitHub refuses the merge when a
push moved the head after the verdict. It also refuses, with a reason, a pull
request whose base is not `base_branch` in `.forger/workloop.config.json`, or
whose base it cannot read.

## Bounding the verify loop

`handover --pr <n> --json` reads the PR's verdict records and says the next move.
A round is one record. A passing latest record means merge. Otherwise the worker
fixes and verifies again while rounds remain (`limits.maxVerifyRounds`). Once they
are spent the command labels the issue `needs-human`, takes it out of the backlog,
comments each unmet or unclear criterion, and exits 1; the run ends as a recorded
failure. A criterion judged `cannot_tell` in more than one round is called out in
the comment as one to reword or make mechanical. `handover --list` reports the
tickets handed over, with the criteria at fault.

## Where a worker puts code

A worker reads `## Structure` in the project's process file before it adds a file: it finds the feature folder, creates one when there is none, never grows a folder `check structure` reports over its limit or frozen, and runs `check structure` before it commits. A new finding is fixed by moving the file, not by waiving it; only the owner waives. The plan command writes the section on a repo that has none.

## A worktree per worker

For workers that run side by side (ADR 0011) each ticket gets its own git
worktree and branch, so no worker moves the main checkout.
`worktree --ticket <id> --json` fetches the base branch, creates
`feat/<id>` from the remote base in a worktree beside the engine's state, and
prints its path; `worktree --ticket <id> --remove` removes the tree and keeps
the branch. `rebase --ticket <id> --json` fetches the base and rebases the
branch inside its worktree, and reports `clean`, `conflict` (with the files; the
rebase is left in progress there for the worker to resolve and continue) or
`error`. Both exit 1 unless they succeeded. The git calls sit behind the
injected command port, so the decisions are tested with a fake one.

## Running workers side by side

`parallelism` in the workloop config is the number of workers the loop runs at
once. It defaults to 1, which is the single-worker loop in the main checkout,
unchanged. It must be a positive integer; zero, a fraction or a string is
refused when the config is read.

Above 1 the engine keeps one lock, one HALT and one state, and starts
workers with the scheduling rule: the candidates in the engine's order, each
taken only if it may run together with every running ticket (a ticket declared
`serial`, an unknown footprint, a shared path or folder, or a dependency keep
it waiting). Each worker builds in its own worktree and branch, is told to stay
current with `rebase --ticket`, and keeps its own timeout.

Facts are read per worker, from its worktree. A run merged only when its own PR
merged or a commit it made is on the base branch; the base moving is no evidence,
since other tickets merge too. If the branch is pushed and unmerged when the worker ends, the engine
rebases it once more: a branch that still conflicts ends the run as `conflict`.
That is a failure that counts once, never a halt; the branch is dropped locally
and on the remote, the ticket stays open, and a later run takes it again.

A HALT stops new starts. Workers still running get `limits.killGraceSeconds`,
then their process groups are ended. Infrastructure errors trip HALT as before.

A fetch the remote does not answer when a worker is placed is no such error: the
worker waits with the backoff of an unreachable tracker, while the others run on.
A continuous run waits for as long as it takes; a bounded one gives up at the
bound and ends as `unreachable` once its other workers have finished. A fetch
that fails for another reason, such as a missing remote or branch, still halts.
Every git command that talks to a remote runs under
`limits.networkGitTimeoutSeconds`.

## State on a branch and the lease

With `state.home` set to `branch` the state record, the event log and a lease
live on the state branch of the remote (ADR 0015), and `status`, `orient` and
`measure` read them from there. Before anything else `run` claims the lease. If
another engine holds a live lease, the run refuses and starts nothing. The
holder renews it at the top of every iteration and on a timer inside a long
one, and releases it when the loop ends. A lease nobody renews expires after its
TTL; the next engine takes it over and records a `lease_takeover` event naming
the previous holder. An engine that cannot renew, because the branch could not be
written or another engine took over, stops starting work, and leaves HALT alone,
since the loop itself is not at fault.

The same setting serves a CI job: check out the repository, set `state.home` to
`branch`, and run. The lease is the guard between runs on different machines;
a CI concurrency group stays useful as a cheap first filter.

## Check records

Inside a worker (`FORGER_TICKET` set), the umbrella `check` appends one JSON line
per opinion that had a finding to `paths.checks`, under the loop's own root:
`{at, ticket, iteration, opinion, check, failed, waived}`. A run with no finding
appends one line with `clean: true` and no opinion. A failed write prints one
warning and never changes the exit code. A worker may not write the file itself.

## What `measure` reports

`measure --json` reports, over all runs or the last N: runs and failures by cause, the share of runs that were off-pick or declined, how often the verifier blocked a PR and how often a PR it passed later failed, the terminal events, and the time, budget cap (`budget_cap_usd`), cost (`cost_usd`) and CI rounds per ticket (a `feat/issue-<n>` branch attaches to ticket `issue-<n>`). It also reports the merged tickets, the tickets that had to be redone and the events that stop the loop until a person acts, and the calls the worker's hook refused (`worker_denials`) by rule and by ticket.

**Cost.** The work log names each worker's session id, the harness's transcript for that session holds the token usage per message, and a price table kept as data turns it into dollars. A project overrides or extends the default prices in `.forger/prices.json`, keyed by model name (a key matches any model id that contains it), each entry giving `input`, `output`, `cache_read` and `cache_write` in dollars per million tokens. A ticket whose session has no transcript, or whose model has no price, reports `cost_usd` as null: unknown, never zero and never the cap. A session's transcript is found from the full id in the work log, or from the shortened id older runs wrote.

**Events.** `events.jsonl` also records what the owner-intervention and pick-versus-built measures need: `picked` (with the ticket), `approval_asked` (the action and who may do it), `halt_cleared` (the halt's reason), `lease_takeover` (the previous holder), `contract_attempt` (the slot, the attempt and the problems), `owner_told` (the kind, ticket and text of each item the supervisor told the owner) and `deps_filed` (the tickets filed by `deps --file`). `events` and `await-event` skip them, so a watcher wakes only on a terminal event or a mid-run `worker_denied` (a call the worker's hook refused, with the rule and the command).

**Rework and escaped defects.** Per merged PR (ADR 0013), read from the tracker and git history. A PR is reworked when a later merge within a window of merges (`--window N`, default the five after it) deletes or replaces lines it added, or is a revert that names it. Context lines around a change, docs, lockfiles and the loop's own bookkeeping files do not count, and neither does a later PR that names the earlier one or its issue, which builds on it on purpose. An escaped defect is a `bug` issue that names a merged PR. A pick-versus-built mismatch is a `picked` event whose ticket differs from the issue the iteration's PR closed. When the tracker cannot be read the section reports unknown rather than zero.

**Opinions.** `measure --opinions` reads the records `check` leaves in a worker and reports, for each installed opinion that has a check, the runs that failed, the tickets that failed and how each ended: fixed (the ticket's last run was clean and it merged), waived (the opinion's last record is a waiver) or still open. Opinions that never failed come last, which is where a rule that costs more than it catches shows up. It also counts, per section of the ticket template, the merged tickets that answered "none". With no records yet it says so and exits 0.

**Comparison report.** `measure --report` folds the measures into the five-measure comparison report of ADR 0012, and `measure --diff A.json B.json` gives the per-measure delta between two saved reports. The report's cost per merged ticket is the session spend of every ticket in the period, merged or not, over the merged tickets; it is null when nothing merged or any ticket's cost is unknown, and `cost_unknown_tickets` counts those tickets. The budget cap is not part of it. A report saved before `worker_commands` existed has none, and `measure --diff` does not compare it.

**Comparison record.** A comparison of two replays is recorded in `.forger/comparisons.json`, a list, oldest first, of `{engine, baseline, at}`: the full commit of the engine the later replay ran on, the full commit the earlier one ran on, and the date. The manager adds an entry by PR after it has run `measure --diff`. `report` then lists the changes to the engine's `packs`, `templates` and `commands` folders merged since the `engine` of the last entry, and asks the owner for a replay; it says so when no comparison is recorded.

**What `report` shows the owner.** Cost per merged ticket (the mean over tickets whose cost is known, with how many are unknown), the rework rate, escaped defects and owner interventions, all from `measure`. `report --json` carries them under `measures`; an unreadable tracker reports them as null, not zero. Owner interventions are unknown, with the reason, when the events file has no record of any kind for a run in the period; the comparison report then carries a null total with the reason, and `measure --diff` gives no delta for it.

**Workers side by side.** With workers side by side (ADR 0011) `measure` reports, from the iteration logs and the scheduling decisions the parallel loop records, never from a worker's account: merges per hour of wall time, split by the parallelism setting in force, with overlapping workers counted once; the conflict rate (conflicted runs over merged-or-conflicted runs) and the pairs of tickets that overlapped a conflicted run, which is evidence the rule paired tickets it should not have; rework, meaning tickets re-run after a conflict; and the rule's verdict mix, by reason, so a rule that answers `serial` almost always is seen as one that buys nothing. Keep parallelism above 1 while merges per hour rise and the conflict rate stays low; otherwise set it back to 1 in the config.

## Engine development

How to build and test the engine itself.

The engine is a real, tested project under `plugins/forger/engine/`:

```
cd plugins/forger/engine
bun install
bun test          # unit tests for config merge, ticket selection, tiering,
                  # prompt building, merge verification, run outcomes, and
                  # stall detection
bun run typecheck # tsc --noEmit
```

Layout - the source is one folder per domain, and the layer is in the path:
the pure core, `adapters/` for the side effects the core is handed, and `cli/`
which wires them together. `check arch` enforces the dependency rule through
`.forger/architecture.json`. Start at [`engine/src/README.md`](../../plugins/forger/engine/src/README.md)
for the folder map; each folder's README says what it owns, which files are
pure, and what it may import. `plugins/forger/bin/work.ts` is the stable entry the plugin
commands call.

Forger runs its own packs. A change to a pack runs `bun plugins/forger/bin/work.ts setup --upgrade`
in this repository in the same PR, and resolves every conflict it reports by hand. A test fails
when the lock falls behind a pack's version or an `.upstream` file is left under `.forger/`.

