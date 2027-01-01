# loop

The unattended loop: start an iteration, spawn the worker, read the facts it
left, decide the outcome, apply it, and decide whether to go again.

## Files

Pure:

- `outcome.ts` - the outcome of a run, decided from facts. It tells whether
  the run built the engine's pick, declined it, or took another ticket.
- `ci-proof/` - the criteria `verify` takes from the head's checks, by
  `verify.ci_proves`. See its README.
- `engine-check/` - the criteria `verify` decides by running their own
  `forger check` in the copy. See its README.
- `verify-progress/` - the judgements an attempt reported before it gave a
  verdict. See its README.
- `verify-diff/` - the diff the verifier reads, with generated and binary files
  summarised. See its README.
- `aside/` - a worker's stop sets its ticket aside (ADR 0020). See its README.
- `deps/` - the version each dependency should move to. See its README.
- `one-ticket/` - the run that builds one named ticket, and its exit codes. See
  its README.
- `ticket-size/` - what a ticket's text and the tree show before a worker is
  spent on it. See its README.
- `split/` - the draft tickets of the parts a decline named. See its README.
- `base-follow/` - brings the checkout up to the remote base before a pick,
  and tells a merge that predates a run. See its README.
- `delivery/` - runs the delivery pack's commands after a merge. See its README.
- `approval/` - what proves the owner's approval of an `owner reviews` ticket:
  who wrote it, as the tracker reports. Also who may start work from an issue.
  Pure.
- `held/` - the hold on a pull request that changes a guard file. See its README.
- `open-pr/` - a picked ticket's open green pull request is verified and merged
  by the engine before any worker starts. See its README.
- `phases/` - the seconds a run spent in each phase. See its README.
- `decline.ts` - what a decline record must hold, and how a run of declines
  becomes a halt.
- `absolute-rule.ts` - warns when a ticket with UI states states an absolute design rule and carries no measured number.
- `criteria.ts` - what makes an acceptance criterion checkable. It may be a
  named test, a command with its result, a sourced number or a named UI state.
  It also finds the subjective words that fail a criterion.
- `claim.ts` - the worker's completion signal.
- `infra.ts` - tells an infrastructure failure or a rate limit from a worker
  failure.
- `prompt.ts` - the per-iteration prompt. It names the engine's pick, or says
  there is none.
- `lease.ts` - the cross-machine lease (ADR 0015). It acquires, renews and
  refuses the lease, or takes over an expired one, with the clock passed in.
  A lease this machine holds for a pid that is gone counts as expired.
  `viewLease` is what `orient` reports.
- `runner.ts` takes, renews and releases the lease when the config puts the
  state on the branch. It also releases on SIGTERM and SIGINT.
- `reviews/` - the periodic whole-repo reviews.
  - `schedule.ts` - what every kind shares.
  - `structure-review.ts` - when a structure review is due, and what holds it.
  - `access-review.ts` - when an access review is due.
  - `draft-plan.ts` and `file-drafts.ts` - file the tickets a merged structure review drafted.
  - The `-io` files file them.
- `state.ts` - the loop state record and `LoopStore`, which persists it
  through the `StateStore` port.
- `halt-label.ts` - decides HALT from the `halted` label and the local HALT
  file.
- `loop-status/` - what the pinned loop issue shows, and when it changes. See
  its README.
- `iteration-log.ts` - the per-iteration log text.
- `status-report.ts` - the machine-readable status a manager acts on.
- `pr-checks.ts` - a PR's CI result, folded from its check rollup.
- `ci-start/` - the jobs GitHub refused to start: the cause it names, and the
  return of the tickets it held.
- `verdict.ts` - the verifier's verdict (ADR 0010). It parses acceptance
  criteria from the issue. A validator holds a verdict to them, with evidence
  resolution injected. A reducer gives `pass`, `block` or `unclear`.
- `verify-input.ts` - what the verifier gets: criteria, diff and gate result,
  never the worker's claims. It also holds the tier the verifier runs on. It
  reads the reply into a verdict record. Invalid output is recorded
  `cannot_tell` for every criterion.
- `scratch.ts` - the disposable checkout folders of `verify` and `critique`.
  They sit under `paths.tmp`, never in the system temp folder. It sweeps the
  checkouts of dead verifies, hourly at most for the supervisor. It tells an
  out-of-space failure (`ENOSPC`, `EDQUOT`) apart and names the folder's free
  space.
- `machine-id/` - the random id that names this machine in a lease. It also
  takes the machine's folders out of a text. See its README.
- `engine-home/` - the engine's own folder outside every checkout, and the seal
  on its verdict records.
- `verdict-store.ts` - reads verdict records and owns their one home. That home
  is in the engine's own folder, one per main checkout. A record outlives the worktree. A merged head with no
  record counts as passed when it carries a `forger/verify` status of success.
- `worktree.ts` - a worktree per ticket, and the rebase of its branch on the
  base (ADR 0011). Names are pure. Git calls go through an injected capturing
  `CommandRunner`.
- `worktree-workspace.ts` - the workspace half of a `Sandbox` as a git worktree, which the engine uses when
  no sandbox is given.
- `parallel.ts` - the parts of the parallel loop that decide or compose
  (ADR 0011). It holds the git calls aimed at a worktree and the folder map
  the scheduling rule reads. It also holds the conflict check after a worker's
  one attempt, and the clean-up that drops a conflicted branch.
- `worker-env.ts` - the role, ticket, iteration and worktree the engine puts in a
  worker's environment. The harness hook reads them back.
- `merged.ts`, `run-facts.ts` - git facts, through an injected `CommandRunner`.
- `merge.ts` - merges a PR only once every check passed. The decision is pure.
  The wait reads the PR through an injected `CommandRunner`. After a merge the code host
  will not close the ticket for, it closes it through the `Tracker`.

Touch the world (their own files, the terminal, the clock):

- `verify.ts` - `verify --pr`. It makes a writable throwaway copy of the PR
  head with dependencies installed. It runs the verifier through the
  `AgentRunner` while the head's checks run, then waits for the criteria that
  need them. It writes the record per PR and head commit.
- `runner.ts` - the outer loop: lock, halt, stall and failure limits, status
  and watch displays.
- `halt-tracker.ts` - the `halted` label and the body on the pinned loop
  issue, through the command port. A failed read means "not halted".
- `iteration.ts` - one iteration, and the close-out of one a dead engine left
  open.
- `labels.ts` - the GitHub labels the loop relies on, declared once. It creates
  the missing ones. It checks a decline's relabel from the issue's labels read
  back.
- `ticket-check.ts` - refuses workable tickets whose criteria cannot be
  checked, before a pick. They leave the backlog as `needs-info`, with the
  failing criteria named.
- `decline-io.ts` - the decline record file. Also the tracker calls that take
  a declined ticket out of the backlog, through the command port.
- `state.ts`, `lock.ts` - the state file with HALT, and the lock of the single
  engine.
- `events.ts`, `schedule-log.ts`, `logger.ts` - the event file, the file of
  scheduling decisions and the work log.

## Entry point

`index.ts`: `AutomationRunner` and the pure decisions above.

## May import

The core: `config`, `backlog` (the interface), `ports`.
