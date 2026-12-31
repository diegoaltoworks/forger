# Open issues: review and solution spike

Reviewed on 2026-12-15 against `b49e43e0fef81474c609c333313ce816e8ac07a1`.
Scope: all 21 open GitHub issues in `diegoaltoworks/forger`. This records proposed
solutions, not approved changes to the engine's authority or completed builds.
Issue numbers below link to the existing backlog; no duplicate tickets are needed.

## Findings and proposed builds

### [#916](https://github.com/diegoaltoworks/forger/issues/916): dependency rebases

The workflow ends with `gh pr merge --match-head-commit`. A behind branch therefore
fails the run. There is no rebase selection or workflow concurrency control.

Keep the current same-repository, bot-author, base, head and green-check tests.
Serialize dependency upkeep per repository/base with cancellation disabled, then
select the oldest eligible behind bot PR, with PR number as a stable tie-breaker.
Ask only that PR's bot to rebase. Re-read state inside the serialized job before
acting. A per-head group alone cannot stop two different PRs racing.

Do the selection after a successful merge too: otherwise the next behind PR can
have no new workflow event to wake it. Also handle a merge-time race by re-reading
the PR and treating the failure as recoverable only if it is now behind. An
unrelated merge refusal must retain its nonzero exit status. Unknown mergeability
is not proof that a PR is behind; use a bounded retry or leave it for a later run.

Use Dependabot's rebase request for this repository; the workflow token updating
the branch would not trigger normal CI. For #884, give Renovate its own supported
rebase mechanism rather than assuming the same bot command. Confirm that mechanism
in an integration trial before claiming support.

Test the script with a fake `gh` executable, recording commands and serving API
fixtures: two behind PRs, merge-time race, unrelated refusal, changed head, fork,
non-bot author, failed status, and no eligible PR. Existing tests check workflow
text; those alone cannot prove selection, ordering or error handling.

### [#884](https://github.com/diegoaltoworks/forger/issues/884): generated dependency workflow

Implement after #916, so consumers inherit its corrected behavior. Generate from
one implementation beside pack setup and run the same behavioral fixtures against
the repository workflow and generated output. Discover workflow display names
from parsed YAML with a `pull_request` trigger, including scalar, list and mapping
forms. Handle missing names according to GitHub's effective naming rules; report
ambiguous duplicate names rather than silently skipping a check.

Read configuration from the trusted base, never from the PR. Retain legacy commit
status checks as well as check runs: the existing workflow checks both, whereas
the issue only explicitly asks for check runs. Require completed checks, reject
pending/failed results, and pin the merge to the tested SHA. Read the PR again at
the mutation boundary. Do not infer safety merely from an empty checks array.

Generated output needs the existing three-hash upgrade contract in
`engine/src/packs/upgrade.ts`: recorded generated hash, disk hash, newly generated
hash. Recompute inputs even when the pack version is unchanged. Preserve refined
files and surface the proposed upstream version through the existing upgrade
mechanism. Test workflow addition, removal, rename, waiver, edited output, and
setup twice. A waiver must also prevent setup from installing an unwanted workflow.

### [#860](https://github.com/diegoaltoworks/forger/issues/860) and [#877](https://github.com/diegoaltoworks/forger/issues/877): engine paths

Confirmed: `hooks/line.ts` still defines the bare variable command, while command
Markdown uses only `FORGER_PLUGIN_ROOT` then `CLAUDE_PLUGIN_ROOT`.

For #860, use `${FORGER_PLUGIN_ROOT:-$HOME/.forger/engine/plugins/forger}` in hook
and gate commands. Match exact known old plain and wrapped commands before the
general `failsClosed` preservation rule; otherwise the old wrapped command is
kept forever. Preserve custom commands. Keep exit 0/2 passthrough and worker
fail-closed behavior. Diagnostics should print the resolved folder and repair.

For #877, explicitly distinguish command fallback from hook fallback: commands
have a plugin root available and may fall back to it if the installed engine's
`bin/work.ts` is absent; hooks have no such guaranteed root. An explicitly set
worker root always wins, even if invalid, so a failure cannot silently switch
versions. Quote the final path. Document this distinction in the issue criteria
instead of requiring literally identical resolution everywhere.

Run generated lines in temporary directories with an executable stub for `bun`:
explicit root, unset/empty root, installed engine present/absent, spaces in paths,
and exit codes 0, 2 and 1 for worker and owner. Assert all harness migrations and
all command files, including the Codex adapter rather than only the files listed
in the original ticket. No changes to the real home directory are needed.

### [#813](https://github.com/diegoaltoworks/forger/issues/813): engine-owned verification

The issue's blocking comment asks what happens on verification failure and when CI
waits. Proposed answer: a fixable verdict or failed check requeues the existing PR
with the engine's criteria and failure details in the next worker prompt. Keep
existing retry limits; exhausted or explicitly blocked work goes to the owner.
Pending CI stays waiting and consumes neither a worker slot nor a failure count.
Use a separately bounded finishing phase after worker exit, with later iterations
resuming it. Do not silently extend the worker deadline.

This fits `open-pr/finish.ts`, which already verifies and merges before spawning a
worker, but its result type needs an explicit waiting result: today some pending
and refused outcomes become a worker note. Reuse that finishing service both
after worker exit and before a later pick. Owner-review PRs can be verified and
handed over, but must never enter automatic merge.

Security limitation: moving verdicts outside worktrees does not isolate them from
a worker running as the same operating-system user. `FORGER_ROLE` is also not an
authentication boundary. The strongest mode needs a worker container or separate
identity without the engine's writable state, merge credentials or App key.
The verifier also executes untrusted project commands: keep its command sandbox
away from those credentials and record its result in the engine process.

Bind a verdict to repository, PR, head SHA, trusted base SHA/config and engine
run. On restart, re-derive untrusted or missing records. Remove acceptance of an
arbitrary successful commit status as a substitute for engine evidence:
`verdict-store.ts:recordedDecision` currently permits exactly that fallback.
Select setup and gate commands from a pinned trusted base; execute tests against
the candidate PR in isolation. Check the head again before posting and merging.

Keep the change atomic as the issue requests. Its ADR must distinguish the
host-mode limitation from the isolated/App-bound guarantee. Test forged records,
forged statuses, a changed head/base, restart, fix rounds, pending CI, worker CLI
refusal, and owner-review. The proposed retry policy resolves the functional
question; the authority/approval-table change still needs the owner review already
specified by the issue.

### [#703](https://github.com/diegoaltoworks/forger/issues/703): owner-review repicks

Confirmed in `iteration.ts`: the post-worker refresh precedes `settle`, which
writes the owner-review labels through `handToOwner`; no refresh follows that
handoff. `settle` excludes set-aside tickets through `backlog.avoid`, but not the
persisted `owner_review_tasks` list.

Refresh after handoff and apply the persisted owner-review exclusion at selection
in sequential and parallel paths. Define how an explicit send-back removes that
exclusion, so fixing the repick cannot make a returned ticket unreachable. If a
stale pick still reaches settlement, an already handed-over ticket with its same
open PR should be neutral, with failures and stalls unchanged. Do not mask a
closed-unmerged PR, revoked verification or explicit send-back as that case.

Add a two-iteration test asserting the second worker receives another ticket,
plus refresh failure, restart with persisted state, send-back, and stale-pick
tests. Merely testing the outcome function misses the cache ordering bug.

### [#687](https://github.com/diegoaltoworks/forger/issues/687): waiting at deadline

Partly implemented. `waitingForVerify` and `beforeWorker` exist, but three gaps
remain: a stop claim precedes waiting in `decideOutcome`; waiting still feeds the
stall increment in `settle`; and no `waiting_for_verify` event is emitted there.
The command's deadline paragraph says to push but does not specify the requested
no-`needs-human` handover.

A direct probe with identical pushed/open/pending PR facts and `timedOut: true`
returned `waiting-verify` for no claim and `set-aside` for a `stop` claim naming
the deadline. Both were neutral, which does not prevent the separate stall count.

Prefer a structured deadline handover over guessing from free-text stop reasons.
Only a deadline-related stop should be superseded by waiting; retain explicit
conflict, security and human-blocked handovers. Waiting preserves the stall counter
as well as the failure counter, emits the new event, and leaves the ticket
selectable. Update event readers/delivery reporting and the command text together.
Preserve owner-review precedence. Cover pending, green, failed and absent PRs,
and prove the next iteration merges with zero worker starts. Coordinate this
state transition with #813 rather than inventing a second finishing path.

### [#684](https://github.com/diegoaltoworks/forger/issues/684): stale merge facts

Closure candidate, not a confirmed remaining bug. `run-facts.ts:gatherFacts`
fetches before reading the remote base; merged PR state is authoritative, with a
tracker closing-PR fallback when the deleted branch cannot be read. Tests cover a
merge during the run, an unmoved-looking base, deleted squash-merged branches and
unrelated base movement. Those tests passed in this spike.

Before closing, match the reported consumer's installed version to this code and
reproduce its incident if it still occurs. A possible remaining problem is tracker
visibility/API failure, not the stale-local-ref cause stated by the issue. Do not
weaken completion checks or add another unconditional fetch without that evidence.

### [#801](https://github.com/diegoaltoworks/forger/issues/801), [#802](https://github.com/diegoaltoworks/forger/issues/802), [#805](https://github.com/diegoaltoworks/forger/issues/805): coverage

#801 already has useful injection through `cli/command.ts:CliDeps` (shell, engine,
clock, stop and service operations), but `CommandContext` lacks explicit output and
exit sinks. Extend that shared seam and call command handlers with fakes. Assert
output, exit status and side effects on normal and refused paths. Keep one PR as
requested, but work through command groups in bounded batches. The issue's latest
handover was lack of time, not evidence that the shared design is impossible.

#802 is also partly prepared: the engine injects time, signals and exit, but its
lease still uses `setInterval`, and watch directly uses interval, process signals
and process exit. Finish one scheduler abstraction including cancellation, then
drive watch ticks, lease loss, signal shutdown and event-write failure without
real delays. Assert workers stop and leases release once. Inspect instrumented
class fields before attributing gaps to the coverage tool.

#805 follows both. Current testing config names one engine LCOV report and a
baseline, with no floor. Produce fresh engine and brand reports, normalize source
paths when combining them, and fail on missing reports. Do not silently change
the single-report config schema without testing its consumers. Count executable
entry logic and justify any call-only entrypoint treatment under the issue's
existing constraint against new exclusions. Gate and CI commands must agree.
This spike did not produce a fresh full coverage report or claim a coverage
percentage; rerun coverage after #801/#802 before enforcing 100%.

### Proving work and longer-term plans

- [#311](https://github.com/diegoaltoworks/forger/issues/311) and
  [#312](https://github.com/diegoaltoworks/forger/issues/312): host and Docker
  backends already ship, as `docs/reference/adapters.md` records. The remaining
  proof needs an actual sample-repository run, configured image, reachable Docker
  API and model credentials. Record exact engine/image revisions, scoped credential
  mode, limits, merged PR and cold/warm timings. A unit test is not that proof.
  Keep #312 as the umbrella until #311 provides it.
- [#275](https://github.com/diegoaltoworks/forger/issues/275): the adapter reference
  still marks Codex, Copilot and OpenCode unproven. Use the same small sample ticket
  in independent clean runs, record gates/verification/merge and harness identity,
  and file failures separately. This spike did not launch authenticated workers or
  merge sample PRs. Tool presence alone would not satisfy the acceptance criteria.
- [#81](https://github.com/diegoaltoworks/forger/issues/81): later comments supersede
  the original missing-tool blocker: SLCR was installed. The remaining trial needs
  a pinned baseline replay, stable requirements for the sample app, and a second
  replay using the same request set with the spec pack. Recheck the prerequisites
  on the actual trial host; do not reinstall blindly. Record unknown requirements
  per run and whether validators catch a deliberate regression.
- [#82](https://github.com/diegoaltoworks/forger/issues/82): retain the dependency on
  #81. ADR 0007 explicitly delays the TypeScript provider until the trial. If the
  trial supports it, implement the normalized provider port with SLCR fixture
  parity and MIT attribution, not a separate interpretation of the checks.
- [#300](https://github.com/diegoaltoworks/forger/issues/300): spike a single CI tick
  against the existing state-store and lease ports first. Prove duplicate dispatch
  cannot claim the same ticket, interrupted jobs recover, and state writes do not
  lose updates. Measure cold-start overhead before choosing persistent workers.
- [#301](https://github.com/diegoaltoworks/forger/issues/301): build on #300 and the
  existing interface plans. First establish tenant/repository authorization,
  credential isolation and durable owner decisions over engine ports; then expose
  one repository's status and approval flow. A dashboard alone does not prove
  safe hosted execution. This is roadmap work, not a ready implementation ticket.
- [#302](https://github.com/diegoaltoworks/forger/issues/302): inventory project
  literals in generated commands/templates and consumers of fixed ticket headings.
  Introduce a versioned section schema with current headings as defaults. Render
  and parse from that same schema, testing legacy issues and overrides. Keep
  security/approval fields mandatory; configurability must not remove authority
  checks. The issue is too broad to call ready without that inventory.
- [#577](https://github.com/diegoaltoworks/forger/issues/577): deliberately deferred.
  A useful bounded spike is a pure release-rule evaluator over merged-ticket and
  health facts, with no deploy capability. Credential isolation, branch pinning,
  failure/rollback policy and approval authority must be decided before enabling
  unattended deploys. This review does not grant that authority.
- [#200](https://github.com/diegoaltoworks/forger/issues/200): generated loop status,
  not a build ticket. Its November timestamp is stale; treat it as historical
  until reconciled with the current engine, never as evidence that a loop is live.

## Build order and acceptance thresholds

Start with #860 then #877, and #916 then #884. Fix #703 and finish #687 before
changing verification ownership in #813. Work through #801/#802 before #805.
#684 needs installed-version confirmation rather than another speculative patch.
The proving and roadmap issues retain their dependencies and external inputs.

| Quantity | Value | Unit | Tolerance | Source |
|---|---|---|---|---|
| Bot rebase requests per run | at most 1 | request | 0 | #916 |
| Worker starts to finish an eligible green PR | 0 | starts | 0 | #687 |
| Waiting outcome's failure/stall increment | 0 | increments | 0 | #687 |
| Automatic merges of owner-review PRs | 0 | merges | 0 | #813 guard |
| Worker-writable verdicts accepted in isolated mode | 0 | verdicts | 0 | #813 |
| Final per-file line/function coverage | 100 | percent | 0 | #805, after #801/#802 |

## Validation performed

Ran Bun 1.3.14 against `loop/outcome.test.ts`, `loop/run-facts.test.ts`,
`loop/open-pr`, `checks/dependency-merge.test.ts` and `adapters/guard.test.ts`:
117 tests passed, zero failed, across six files. Ran the direct #687 decision probe
described above. These establish current behavior, not implementation of the
proposed fixes. No workflow, issue status, permission, live loop or PR was changed.
