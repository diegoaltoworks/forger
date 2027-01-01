# The loop

## Roles

| Role | Is | Does | Never does |
|---|---|---|---|
| **Owner** | the person the work is for | asks, decides, reviews designs, approves anything hard to undo | needs to babysit a run |
| **Manager** | an interactive agent session with the owner | intake, ordering, dispatch, watching, verifying, reporting, refining the process | implement a ticket, edit product code |
| **Supervisor** | a long-running process with no AI in it | follows the loops' events and acts by a fixed approval table; queues the rest for the owner | decide anything the table does not name |
| **Engine** | a detached long-running process | picks the next ticket, starts workers (as many as `parallelism` allows), verifies and merges their pull requests, enforces the budget, counts outcomes, halts | decide what a ticket means |
| **Worker** | a headless agent session, one per ticket | reads the ticket and the code, builds, runs the gates, opens the PR | pick a different ticket than the order says, bypass a gate |
| **Verifier** | a fresh agent session the engine starts on a pull request's head | judges each acceptance criterion against the checked-out head and records a verdict | build, merge or edit the branch |

The manager is a peer of the owner, not a worker. When it feels the urge to
fix code itself, the fix belongs in a ticket.

## Files

All per-repo. The engine is generic; everything project-specific lives in the
consumer repository.

They live in `.forger/`, a folder forger owns, so any harness can run the loop
without its own settings being mixed with forger's. The harness that runs the worker is an adapter
chosen by the `harness` config key (ADR 0009).

| File | In git | Owner of writes | Purpose |
|---|---|---|---|
| `process.md` | yes | manager (by PR), workers (gotchas, by PR) | the per-repo brain: what the repo is, the gates, the rules, what the gates miss, the ticket shape |
| `backlog.json` | yes | manager (queueing, by PR), workers (status, in their PR) | the backlog when the tracker kind is `local`; on GitHub and Jira the tracker's issues are the backlog and a merged PR closing one is its completion |
| `workloop.config.json` | yes | owner | gates command, model roles and budgets, limits, parallelism, paths, tracker |
| work order | no | manager | the owner's current priority, read by every worker first |
| `state.json`, `work.log`, `output/` | no | engine | counters, logs, per-iteration output |
| `HALT` | no | engine or worker | stops the loop until a person clears it |
| `runner.lock` | no | engine | the pid of the one live engine; a second `run` refuses, a dead pid is taken over |
| `declined.json` | no | worker (`decline`), engine | the worker's decline of the pick; the next run of that iteration reads it once and deletes it |
| `worktrees/` | no | `worktree` | one git worktree per ticket, created from the remote base branch and removed after the run |
| `checks.jsonl` | no | `check` | one record per opinion per `check` run inside a worker: ticket, iteration, check, and the count of failed and waived findings; a clean run is one record with no opinion |
| `tmp/` | no | `verify`, `critique` | the disposable checkout of a PR's head each makes, removed when it finishes; kept out of the system temp folder, which may be small and shared |
| `events.jsonl` | no | engine | append-only log of every step the engine takes (picks, outcomes, merges, set-asides, halts, engine gone), one JSON line each, for watchers |
| verdicts, outside the repository | no | engine | one sealed record per verified PR head commit: a judgement and evidence for each acceptance criterion; a push after it makes it stale ([where they are](reference/safety.md#the-engine-verifies-and-merges)) |
| owner notes (`human.md`) | yes | workers and manager | what only the owner can do: switches, checks owed, open choices |
| memory notes | no (user profile) | manager | durable preferences and lessons, one fact per file |

## The lifecycle of a request

```mermaid
sequenceDiagram
    actor Owner
    participant Mgr as Manager
    participant Eng as Engine
    participant Wrk as Worker
    participant Repo as Repository
    Owner->>Mgr: request
    Mgr->>Mgr: investigate code, logs, deploy
    Mgr->>Repo: labelled issue, by the ticket template
    Mgr->>Repo: work order
    Eng->>Repo: pick the next ticket
    Eng->>Wrk: start one worker
    Wrk->>Repo: branch, build, gates, push, PR
    Eng->>Repo: verify the PR, wait for CI, merge
    Eng->>Repo: decide the outcome from facts
    Mgr->>Repo: verify the merge and the deploy
    Mgr->>Owner: report in plain words
```

The ticket is queued as the labelled issue on GitHub, else in `backlog.json` by PR.

Upkeep takes the same path: [`deps --file`](04-managing-the-loop.md#dependency-upkeep)
files dependency bumps as tickets. A pull request that is not a ticket's, such as
a dependency bot's, the loop leaves alone. A person's own fix passes the same
gate with a short body: [what it needs](reference/engine.md#a-pull-request-that-is-not-a-tickets).

A spike follows the same path but produces a design (a doc, decision rows,
boards) and build tickets, which wait for the owner's review unless the owner
said to build straight after.

## Ticket statuses

| Status | Meaning |
|---|---|
| `not_started` | the engine may pick it |
| `completed` | merged |
| `deferred` | parked on purpose |
| `needs_human` | only a person can do it; dependents wait |
| `merged_open` | open, though a merged PR of the loop's names it; not picked, and not done |
| `closed` | the issue was closed some way other than a merged PR (GitHub tracker only); neither done nor work to start |

```mermaid
stateDiagram-v2
    [*] --> not_started
    not_started --> completed: PR merged
    not_started --> deferred: parked on purpose
    not_started --> needs_human: only a person can do it
    deferred --> not_started: owner un-parks it
    needs_human --> not_started: person has done it
    not_started --> merged_open: merged PR names it, still open
    not_started --> closed: issue closed without a merge
    completed --> [*]
    closed --> [*]
```

`merged_open` is a state of the status table, not of the diagram's moves: it
leaves only when the issue is closed or the ticket changed. `closed` exists only with the GitHub tracker: the issue was closed some other
way than by a merged PR, so it is neither done nor work to start.

`completed` must mean merged. A worker that marks a ticket completed before its
PR merges can mislead the engine (see the failure catalogue).

## Before the first pick

`run` brings the base branch up to date itself. On the base branch, with no other engine holding the lock and no uncommitted change besides the engine's runtime files, it fast-forwards to the remote and, when that changed the plugin it runs from, starts itself again once on the new code. A failed fast-forward stops the start with git's reason; nothing is stashed, reset or discarded, and any other checkout is left as it is.

A running loop follows the base too, because anyone can merge: the engine, a worker or a person. Before a pick it fetches and fast-forwards the checkout, so a ticket that is merged is not picked again. If the checkout cannot move forward (another branch, local commits, or uncommitted work in the way), the engine changes nothing in it and warns. With a backlog file, it reads which tickets are completed from `origin/<base>` and does not pick them.

A run whose pull request was merged before the run started merged nothing. It ends as `already-merged`, counts toward the stall limit, and is not judged as a merge of its own.

## One engine iteration

The engine does not take the worker's word. It gathers facts about the
repository after the worker ends and `decideOutcome` (a pure function, with a
test per branch) turns them into a status.

```mermaid
flowchart TD
    S[pick the next ticket] --> W[run one worker under a deadline]
    W --> F[gather facts: own work merged, PR checks, branch pushed, backlog status, timeout, claim, decline record]
    F --> M{the run's own work merged?}
    M -- yes --> R{PR checks failing or pending?}
    R -- yes --> MR[merged-red: failure, halt naming the PR and check]
    R -- no --> V{passing verdict for the PR head?}
    V -- no --> UV[unverified: failure, halt naming the PR]
    V -- yes --> OK[completed: success, failures reset]
    M -- no --> I{platform error?}
    I -- yes --> E[error: neutral, halt]
    I -- no --> DC{declined the pick on the record?}
    DC -- yes --> DE[declined: neutral]
    DC -- no --> D{backlog says completed?}
    D -- yes --> X[failed: diverged, halt]
    D -- no --> H{worker signalled stop?}
    H -- yes --> HL[halted: neutral, halt; a complete conflict block adds its options]
    H -- no --> T{timed out?}
    T -- yes --> TO[timeout: failure]
    T -- no --> C{claimed complete?}
    C -- yes --> FC[failed: claim without a merge]
    C -- no --> P{branch pushed?}
    P -- yes --> PA[partial: failure]
    P -- no --> FN[failed: nothing happened]
```

After a merge, a project with the delivery pack gets its own commands run before the next pick (ADR 0022): `deploy` when configured, then `check`, in the main checkout at the merged commit. A pass records `delivered`. A failure records `delivery_failed`, files one `P0` issue with the intake label that links the merged PR and ends with the failing command's output (an open one is commented on instead), and then runs `rollback` when configured, recording `rolled_back` or `rollback_failed`. A failed delivery does not halt and the new issue is a normal pick; a failed rollback halts, since the build is broken with no way back. Delivery never changes whether a merge happens, and without the pack nothing runs.

The engine's pick is the contract, and the worker's prompt names it: the worker builds that ticket or declines it, and is never asked to choose. A run with no workable ticket gets a prompt that says so. The engine reads the result from the pick's branch and pull request first. A branch for any other ticket counts only when the run committed on it, so a pull request that is verified or merged beside the worker is not read as its output. Such a branch, with nothing on the pick's own, is `off-pick`,
a failure, even when its own PR merged: the work is real but is never counted as
the pick's completion. A decline record for the pick, with nothing merged, is
`declined`, the one sanctioned exit, and it is made with
`decline --ticket <id> --reason blocked|too-large|unclear --detail <text>`: the
command writes the record and takes the ticket out of the backlog (on GitHub the
intake label becomes `needs-info` and the detail is commented on the issue), so
the same ticket is not picked again. `decline` reads the issue's labels back and exits non-zero, naming the label, when the relabel did not hold; `setup` creates any loop label the repository lacks, and `orient` reports a missing one as an anomaly. A decline counts toward the stall counter,
and `limits.maxConsecutiveDeclines` declines in a row halt the loop with a line
naming each ticket and reason; `report` lists the declined tickets. A record for
a different ticket is a failure. The iteration log header always prints the engine's pick next to the
ticket the run was held to. A timed-out run's log also names the worker's branch, its last commits and the PR with its state, and ends with the worker's output. The full table is in ADR 0008.

A run's log header also says where its time went, in a `phases:` line of
seconds, timed on the engine's clock:

- `build` - from the worker's start to the first push of the ticket's branch.
- `checks` - from that push to the checks of the branch's head concluding.
- `verify` - the time `verify` ran, all rounds together.
- `merge` - from the passing verdict to the merge.

A phase the run never reached is absent. No second is counted twice, so the
phases never add up to more than the run: `checks` and `build` leave out the
time `verify` and `merge` took. A run that ended at its time limit with a pull
request open also says `at_deadline: true`. `measure --json` gives both for each
run, under `run_phases`. A pull request the engine finishes before any worker
starts has no run log, so no phases.

A worker's `stop` is a verdict on its one ticket, not on the loop. A `stop deadline` with
its pull request open and not failing is no such verdict: the ticket waits for
`verify` ([An open pull request](#an-open-pull-request)). For any other stop the engine
labels the issue `needs-human`, posts the reason (or, for a `stop conflict`,
the options), records a `set_aside` event and picks again. The next pick also
skips every ticket that shares a footprint with one set aside in this run.
`limits.maxSetAside` set-asides for a shared cause (credentials, network, a red
base branch, a reason the engine cannot place) in a row, with no merge into the
base between them, halt the loop. A set-aside that is the ticket's own does not
count. An
infrastructure error, a merge on red checks, an unverified merge, a backlog
entry that reads completed with nothing merged, too many failures in a row and
a stall still halt, because none of those belongs to one ticket
([ADR 0020](adr/0020-a-stop-that-belongs-to-one-ticket-sets-the-ticket-aside.md)).

GitHub can refuse to start a repository's Actions jobs, for example over
billing. The checks of a pull request then fail with no step run. When every
failed check reads so, and GitHub's annotation says the job was not started, the
engine sets the ticket aside with the reason `CI did not run`, whatever the
worker said. A halt on such set-asides names that cause, and `recover` leaves it
to the owner. The owner acts on the repository's Actions settings, then runs
`resume --cause <issue>`. The engine reruns the refused jobs to find out whether
CI runs, so its token must be allowed to write to Actions. Once CI runs, these tickets return to the Backlog with no `decide`.

A green merge is the only progress. Failures count toward a halt; a run that
merged and then timed out is still a success, with a warning. A merge made on
red or unfinished checks is never a success: the engine merges only on a
passing verdict and green checks, and a merge that got past it halts the loop.

## The stages as data

The order of the stages, the slots each runs and the gate after each is a
definition, not prose in the command files, and a project's overlay can disable
a stage, add a slot or replace a gate but cannot reorder (ADR 0016). The
definition, the plan a run keeps and the output contract of each slot are in
[`reference/pipeline.md`](reference/pipeline.md); the slots and how a project
maps a skill onto each are in [`reference/skill-slots.md`](reference/skill-slots.md).

## Who merges a ticket

A ticket's `## Merge` section says `when green` (the default) or `owner reviews`.
An `owner reviews` ticket is built and gated by the worker and verified by the
engine on the criteria machines can check, and its PR is left open: `merge` refuses it. The engine
labels the PR and the issue `owner-review`, records an `owner_review` event and
picks the next ticket, so the loop does not halt on a judgement only the owner
can make. If such a ticket is picked again while its PR is open, green and
verified, the run does not count as a failure. It does count towards a stall, so a
loop that only finds finished work still ends. A ticket blocked by it stays blocked until the PR merges. When the
owner merges, the issue closes and the engine counts the ticket completed on a
later iteration.

## After the worker exits

A worker's job ends at "pull request open and gates green". The engine verifies and
merges after the run ([ADR 0027](adr/0027-the-engine-verifies-and-merges-after-the-worker-exits.md)):

- It runs `verify` and then `merge` from its own checkout, with the gates and the
  setup command of the base branch.
- A failed check or a verdict that is not a pass records a `fix_round` event. The
  ticket stays in the backlog, and its next worker starts on the same pull request
  with a note of what refused it. After `limits.maxVerifyRounds` refusals the ticket
  goes to the owner with `needs-human`.
- Checks that are still running are no failure and use no round. The run is recorded
  as `waiting-verify`, and a later iteration finishes the pull request with no worker.
- Checks that GitHub never started use no round either. The ticket is set aside with the
  reason `CI did not run`.
- An `owner reviews` ticket is verified and never merged by the loop.

A loop that is already running keeps the engine it started with. It takes up a
change to these rules after it ends and its checkout is updated.

## An open pull request

A picked ticket whose pull request is already open and not failing is verified
and merged by the engine, with no worker. When another merge has left its branch
behind the base, the engine first merges the base into it, as the code host's
update does, and never rebases or force-pushes it. It records a
`branch_updated` event, waits for the checks of the new head and verifies that
head. `events --json` lists the event and the run goes on. A conflict, a failed
update, a failed check or a verdict that is not a pass starts a worker told
what refused it. A run that ends with its pull request pushed, open and not failing
is recorded as `waiting-verify` with a `waiting_for_verify` event. This holds for a run
killed at its deadline and for a worker that ends with `stop deadline`. It is not a
failure, a stall or a set-aside, and the ticket stays in the backlog. A later run that
leaves the same head waiting does count towards a stall, so a pull request `verify`
keeps refusing cannot take workers without end. A deadline with no open pull request,
or with a failed check, is not a wait: a stop then sets the ticket aside.

A ticket whose Merge section says `owner reviews` is never
merged this way unless the owner approved it ahead of time with `approve <n>`; the
`merged` event then says it was approved, and **Merged** in the report marks it.
`docs/04-managing-the-loop.md` says whose pull requests this covers.

## Engine reference

The engine's hook layer is in [`reference/safety.md`](reference/safety.md#the-hook-layer). How a pull request is verified, how the verify loop is bounded, a worktree per worker, workers side by side and the state lease are in [`reference/engine.md`](reference/engine.md#verifying-a-pr).

## Invariants

- One engine at a time, checked before every start (the lease across machines, the lock on one).
- One worker per ticket per iteration.
- Gates green before every commit and merge.
- The base branch is protected; every change, the manager's included, goes
  through a PR.
- A HALT is cleared on the owner's word, except a known-recovery halt whose check passes, which the supervisor resumes alone and reports ([approval table](04-managing-the-loop.md)).
- The run budget is not raised; the process is made faster.
