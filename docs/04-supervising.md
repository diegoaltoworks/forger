# Managing the loop

The manager is the interactive session that works with the owner, and the
primary way in. The supervisor is a process with no AI in it: the manager's hands
that outlive it
([ADR 0024](adr/0024-the-supervisor-is-a-process-and-the-manager-is-a-session.md)).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/diagrams/forger-events-dark.svg">
    <img alt="The loop writes each step to an append-only event log that the supervisor and the manager read, and the owner's answers reach the log through the manager." src="../assets/diagrams/forger-events-light.svg">
  </picture>
</p>

The loop writes each step to an append-only event log. The supervisor and the manager read it. The supervisor restarts the loop and tells the owner when input is required, and the owner's answers reach the log through the manager.

## The supervisor

### Who starts it

When `orient --json` answers `manager_step: start_supervisor`, no supervisor
holds the loop, and the manager starts one: `supervise --repos PATH,PATH
--detach`, one for every loop it manages. The process starts in its own session
and outlives the manager's. The command prints its pid once it holds every loop,
and refuses while a supervisor holds any of them, naming the holder.

### What it does alone

`supervise --once [--repos PATH,PATH]` is one tick of the supervisor, over those
repositories or the current one. For each loop it starts the engine, restarts
one that died without a halt, or runs `recover`, as far as the approval table
lets the supervisor. Everything else it queues for the owner: a halt or a
timeout it cannot recover, a start that failed, a ticket set aside or waiting
for an answer, and a PR waiting for review. It exits 1 when a step failed or a
loop could not be read. `recover` verifies an unverified merge with the
verifier; the supervisor itself calls no model.

`supervise --repos PATH,PATH` is the same tick in a process that runs until
`SIGTERM` or `SIGINT`. It runs a loop's tick when an event lands for that loop,
and every `supervise.interval_seconds` besides, which finds what no event
announces. A `merge` run by the manager or the owner records an `owner_merged`
event with the ticket and the pull request, so a loop that ended blocked on the
owner starts again as soon as the merge lands. A merge made by the engine or its
worker records none, and neither does one made on the code host, which waits for
the interval. `approve <n>` records an `approved` event, which wakes it the same
way. It holds a lease of its own for each loop, apart from the engine's:
a second supervisor names the holder and leaves that loop out. It releases its
leases as it ends, and writes each step to the loop's log.

It also guards against an engine that is started over and over. Past
`supervise.max_restarts` starts with no progress between them it queues
`restart_limit` and starts that loop's engine no more. Progress is a merge (the
engine's own, or one an `owner_merged` event records) or a pull request left
open for the owner to merge: either resets the count, since a loop that waits
for a person is not a loop that builds nothing. The item names each start it
counted, with its time and how its run ended. Start the engine by hand once the
cause is dealt with.

`status` lists as an anomaly a supervisor whose engine is not the checkout's,
naming both versions; restart the supervisor to run the checkout's engine.

`send-back --pr N "<why>"` returns an owner-review pull request to a worker. It
records a `sent_back` event, which wakes the supervisor, and withdraws an
approval given ahead of time. A pull request sent back goes to a worker before
anything merges it, even when the ticket is approved again. Never move the
`owner-review` label by hand: `orient` names an issue that carries it with no
open pull request, which the engine skips.

### What it tells the owner, and when

Both forms tell the owner what they leave for them. A `halt`, a `timeout`, a
`start_failed` and a `restart_limit` are told at once. The rest go together as a
digest, at most once per `supervise.digest_minutes`, and the digest is the
**Waiting on you** section of `report`. Telling is a comment on the loop's
status issue and, when `supervise.notify_command` is set, that command with the
text on its standard input. A loop whose backlog is a local file has no status
issue, so only the command reaches its owner.

Each item told is recorded as an `owner_told` event with its kind, ticket and
text, and is not told again until it changes or what it was about has ended
(the halt is cleared, the ticket is picked again). A failed notify command is
logged and stops nothing; the item counts as told when the comment was written.
Environment values and tokens are removed from the text before it is sent,
logged or recorded.

### Its settings

The `supervise` block of the [config](reference/configuration.md) holds
`interval_seconds`, `max_restarts`, `digest_minutes` and `notify_command`, per
repository.

### How to keep it alive

`supervise --unit --repos PATH,PATH` prints a service definition that restarts
the supervisor when it fails: a systemd user unit on Linux, a launchd agent on
macOS, and when a loop uses the docker sandbox a container command with a
restart policy. It writes and installs nothing: what a machine runs at start is
the owner's decision. Save the printed text where its first lines say.

The definition reads its environment from `~/.config/forger/supervisor.env`.
That file sets the plugin folder (`FORGER_PLUGIN_ROOT`), a `PATH` that finds
`bun`, `git` and `gh`, the model credential and the tracker token. It holds a
secret: keep it readable by its owner only, and never in a repository.

A supervisor started with `--detach` does not come back after a restart of the
machine until a manager starts it again. `status` and `orient` say when a
supervisor holds a loop, with its process id.

## The manager's session

The manager walks the same layers every session, in order, and reports
against them. Improvising each session is what this replaces.

One session is the **manager of one or more loops**, however many repositories they run in. With several repositories
it asks for one report (`report --repos`), and when it watches (see
[Dispatch](#4-dispatch)) it runs one watcher over all of them rather than one per
repository. Every event and item it gets back names the repository it came from.
A watching manager reads mid-run events as they land,
not only the terminal ones: a `worker_denied` is reported when it happens, and
repeated denials on one ticket are a sign the ticket needs restating, not a
worker to retry.

## 0. First run: settle the owner's choices

Asked once, written down, refined later (see `05-refining-the-process.md`):

- **Reporting:** cadence, timezone, channel, and what interrupts immediately.
- **Intake policy:** what may be filed without asking; whether to investigate
  code and logs first (yes); the default label for a spike's build tickets.
- **Approval policy:** what needs the owner (clearing a HALT, resetting counters,
  killing processes, data in production, anything outward-facing) and what the
  manager may do alone (filing, ordering, starting the engine, merging
  manager PRs that touch only the backlog or the process docs).
- **Budget and speed rules:** per-ticket time and money, and the rule that the
  budget is not raised.
- **Ticket template and writing rules:** sections, punctuation, banned words,
  documentation discipline.
- **Sources:** tracker, CI, deploy, logs, design artifacts.
- **Identity:** which account the loop acts as, and how its token is scoped to
  the loop's processes only.

## 1. Orient

- Read the playbook, the open owner questions and the memory notes.
- Engine status, HALT (the `halted` label on the pinned loop issue, or the local HALT file), whether an engine is alive.
  Add the label with a comment to stop the loop from anywhere; remove it to resume. The issue body is a generated status view.
- The loop lease, when the state lives on the branch. `orient` reports it: a live lease held by another machine is the
  reason not to start, and a stale lease of this machine is an anomaly the next start clears. Restarting an engine
  needs no wait: a stop by SIGTERM or SIGINT releases the lease, and a lease left by a killed engine on this machine
  is taken over at once.
- The base branch against its remote. The engine runs its own code from the loop's checkout, so a base branch
  behind `origin/<base>` means every restart runs old code. `orient` lists the gap as an anomaly while no engine is
  alive and says `run` closes it. `run` fast-forwards the base branch before its first pick when the checkout is on
  it, no other engine holds the lock, and the only uncommitted changes are the engine's runtime files (the ones
  `setup` adds to `.gitignore`). It is fast-forward only: nothing is stashed, reset or discarded, and a checkout with
  any other uncommitted change is left as it is; `orient` lists those changes as an anomaly by path, and then does
  not say `run` brings the checkout up to date. When git refuses, `run` does not start and prints git's reason.
  When the update changed files under the plugin the engine runs from, the engine starts itself again once with the
  same arguments so that it runs the new code.
- The hooks gate. A repository set up before a gate existed fails it on a clean base branch, and a worker would
  spend an iteration to find out. `orient` lists it as an anomaly and `run` refuses to start; both name the fix,
  `work.ts setup` in the repository, which keeps the config and adds what is missing. Commit what it writes.
- Who pushes the state branch. When `resume` or `run` cannot write it, the message names the GitHub identity in use;
  the loop's scoped identity must be set in that shell.
- What merged since the last session; what the checked-out branch really is.
- Anything stuck: a ticket marked completed with no merged PR, a branch with
  commits and no PR.

## 2. Intake

For each owner message:

1. Investigate: read the code, find the likely cause, check logs and the deploy.
2. File the issue by the template, labelled.
3. If the request implies a standing rule ("from now on every ticket..."), it is
   two things: the ticket, and a process change (step 8).
4. Answer the owner with the issue link and the defaults chosen, and ask only
   the questions that change the work, each with a recommendation.

### Dependency upkeep

`deps --file` turns the dependency plan into tickets, which workers build, gate,
verify and merge like any other. The manager runs it as upkeep, by hand or from
a scheduler the owner already has, and reports what it filed
(`file_deps_tickets`); the supervisor does not run it. A major that is blocked
comes back declined, naming what blocks it. Once the bumps have merged,
`deps --close-superseded` closes the dependency bot's pull requests the base
branch has overtaken, and the manager reports what it closed
(`close_superseded_bot_prs`).

### An outside pull request

`orient --json` lists an open pull request from an account other than the
loop's as an anomaly, and `backlog --json` lists the tickets such a PR holds
(`held`). The engine does not pick a ticket that an outside PR references, by a
closing reference or by the issue number in the title; the ticket waits on the
owner, and `orient` names the PR. `backlog` names the account that opened it.

When that account is one of the loop's, such as the one it ran as before, the
owner adds it to `tracker.loop_logins` in the
[config](reference/configuration.md): who counts as the loop is a trust
decision. Otherwise triage the PR, and never run its code:

1. Read the diff and its checks as text. Do not check the branch out or run its
   tests or scripts on the loop's machine.
2. Compare it with the ticket's acceptance criteria and the repository's rules.
3. Give the owner one recommendation with the reason: adopt it (the owner
   merges it, or asks the contributor to fix what is missing), ask the
   contributor for changes, or close it with thanks and say why. Closing is the
   owner's call.
4. Reply to the contributor only in words the owner approved.

Once the PR is merged or closed the ticket is workable again.

A ticket declined as too large lists the worker's suggested parts on the
issue. `split <n>` files them as drafts without the intake label: fill in each
one's sections, then label it.

## 3. Order

- Add new tickets to the backlog by PR, with `depends_on` wherever order
  matters.
- Update the work order with one explicit line: which ticket is next, and what
  waits for what. Vague wording ("finish X") has been misread; name the ticket.
- Confirm the engine's next pick matches the order.

## 4. Dispatch

- One supervisor over every loop the session manages, started with
  `supervise --repos PATH,PATH --detach`, with the loop's identity scoped to its
  environment. It starts each loop's engine, with `run --continuous --detach`. Under the docker sandbox the engine is a
  container with a restart policy, named for the repository; it starts worker
  containers through the Docker API socket it is given and mounts no host home
  folder. Under the host sandbox it starts in a new session and process group.
  `orient` and `status` show which.
- A background job of a session is not enough: it is signalled when the session
  ends, and the loop stands idle. An engine ended by a termination signal records
  a `stopped` event with the signal. It is no halt: the supervisor starts the
  engine again, with no `resume`.
- Record the engine's real process id, not its launcher's.
- Under a supervisor the manager starts and restarts no engine, except on the
  owner's word after `restart_limit`. It runs one watcher, `watch --repos`, over
  every loop it manages only while it holds an owner approval that waits on an
  event (merge when green, close once merged, release when the Backlog is done);
  with none, it runs none and reads `report`. The watcher follows
  terminal events (completed, HALT, stalled, timed out, too many failures,
  engine gone, stopped) and mid-run ones (`worker_denied`, `recovered`, `owner_merged`, `sent_back`), and reads event
  files, so it has no command line to match itself.

## 5. Watch and verify

On each tick, from facts, not from labels:

- The checked-out branch, its commits, the working copy.
- The PR and CI, reading failures from CI's own logs.
- The merge reaching production (a ready deploy).
- A waiting release: `status` flags an open release pull request whose latest
  checks were cancelled, with the command that runs them again.
- The counters.

Act on anomalies by the approval policy. A worker that timed out after pushing
has made progress; a ticket marked completed with nothing merged is not done.
Verify each merge against its PR's CI result: `facts --json --issue <n>` gives
the closing PR's `checks`. A merge whose checks are anything but `success`, on a
repo with CI, is an anomaly: the worker merged red or did not wait. The engine
makes the same check after every run and halts with `merged_red`, or `unverified` when the PR head has no passing verdict.
A halt with a known, checkable recovery is recovered by `recover`; see below.
The base branch should require the `forger/verify` status that `verify` sets,
so GitHub refuses such a merge before it lands; `orient` reports a base branch
that does not, and `setup` adds the check when its token can change the branch
protection.
The worker's hook records each call it refused as a `worker_denied` event, with
the ticket, the rule and the command. It is a mid-run event: `events --json`
lists it, and `await-event` and `watch` wake on it, but the run goes on. Report it; denials
repeated on one ticket mean the ticket or the process tells the worker to do
something it may not. `measure` counts them by rule and by ticket (`worker_denials`).
`verify` and `merge` refuse when the engine they run from has uncommitted changes, and record `engine_changed`
(a mid-run event, like `worker_denied`) with the ticket and the paths. They wait `limits.engineChangedWaitSeconds` for the changes to go first. The worker stops without declining, and
the loop halts naming the command and the paths; the ticket is not set aside. Commit or discard the changes in the
engine's checkout, then resume.
`verify` and `merge` also refuse a worker that runs them from another engine than the one that started it (for example the copy inside its own worktree), and record that as a `worker_denied` event under the rule `other-engine`. The loop goes on: the refusal prints the command to run through the starting engine. `measure` counts it with the hook's denials.
`verify` finds a PR's ticket from a `Closes #n` line in its body, then from a
`feat/issue-<n>` branch (on a local tracker, `feat/<ticket-id>`). A PR the
manager opens for itself carries `Closes #n` or an `## Acceptance` section of
checkbox criteria in its body; one with neither is refused and cannot merge.
A ticket whose verification ran out of rounds carries `needs-human`; The report's
**Handed over** section (and `handover --list`) names it with the criteria at fault.
When a verdict is not a pass, or a citation did not check out, `verify` keeps the
verifier's command log beside the verdict record (the record's `commandLog` names
it); it stays on the machine and is never posted to the tracker.
The verdict is read from the verifier's reply, its own words apart from any event
stream the harness prints. When no verdict can be read from it, `verify` keeps the
reply beside the record as well (the record's `reply` names it), the problem says
whether the reply held no JSON verdict or the verifier said nothing, and the
`forger/verify` status reads `no verdict read`: a failure, like any verdict that
is not a pass, but one where nobody judged the work.

## 6. Sync

After a merge that changes design artifacts, sync them to wherever the owner
reviews them, merging any edits made there, and record the commit synced to.

## 7. Report

In plain words, in the owner's timezone:

- **Merged** in the period, with what it means for a user. The period runs
  from the previous `report` (or `report --since DATE`).
- **In progress**, the real branch.
- **Flaky gates**: each gate that failed and passed on a rerun with no change (`flaky_gate` events), naming the check and the failed tests.
- **Next.**
- **Waiting on you**, each item with a recommendation: every open issue
  labelled `needs-info`, `needs-human` or `needs-triage`, every open PR labelled `owner-review` (with its link) whose ticket the owner has not approved, every Proposed ADR,
  and a halt or anomaly. The recommendation is the one the text states, else
  the report says the text makes none. In a repository that holds the engine, a
  process change merged since the last recorded comparison of two replays adds
  one item that recommends a replay, and a repository with no record is told to
  record a first comparison.
- **Process changes since the last comparison**: the changes to the engine's
  packs, templates and commands since the record in `.forger/comparisons.json`,
  oldest first. Left out where the repository does not hold the engine.

`report` ends with **Cycle time**, over the runs started in the period: the
median and upper-quartile run length, the median seconds of each phase, and the
share of runs that ended at their deadline. It lists each command that one run
ran more than once, with the same words in the same folder, and the seconds
spent beyond the first time. The command log of a run holds what went through
`run-logged`, which is what the verifier runs during a worker's run. A command a
worker or a commit hook runs directly is not in it. `measures.repeated_min_seconds`
leaves out short commands. The log stays on the engine's machine.

To clear what waits, the owner types `/forger:desk` in a session at the
repository. It walks the list of `desk --json` one item at a time, with the
evidence and a recommendation, and records each answer with the command the item
names. It gives the session no authority the [approval table](#approval-reference)
does not: the answer is the owner's, given in that session.

Interrupt at once for a halt, a timeout or anything that touches production.
When the backlog empties, stop the cadence with a final list of owner items.

## 8. Retrospect and refine

After a halt, a timeout, a misbuilt ticket or an owner correction, and
periodically: run the refinement loop in `05-refining-the-process.md`.

A failure seen is added to [the failure catalogue](06-failure-catalogue.md): open
an issue for it, then add the Open row that links it. `forger catalogue --update`
moves the row to Fixed once the issue closes by a merged PR.

To see which skill ran in which slot of a run, read its `plan` in `status --json`
while it is in flight, or the per-ticket plan lines of `measure` afterwards.

## Tools the manager calls

Every fact and decision above comes from a command, so a session does not
improvise them:

- `orient --json`: halt, attach, start or nothing to do, with anomalies, and
  `manager_step` when no supervisor holds the loop.
- `status --json`, `backlog --json` (which also lists `held` tickets and anomalies): counters, the runs in flight, next pick.
  Each in-flight run reports its ticket, worker pid and whether that pid is
  alive; `current_ticket` names the oldest. The counters are global across
  runs, and a merge by any run resets the stall counter. A state file written
  before the run list existed reads as one in-flight run while its status is
  `running`.
- `events`, `await-event`: the terminal-event file, read as data.
- `watch --repos PATH,PATH`: follows several loops' event files at once and
  prints each new event, terminal or mid-run, as one JSON line tagged with its
  repository. It prints at once, reports a repository it cannot read, and exits
  2 at its timeout. `report --repos PATH,PATH` is the matching report: merged,
  in progress and waiting on the owner across the loops, each item tagged.
- `facts --json [--issue N] [--pr N]`: the loop checkout's branch, whether it
  is clean, the base head on `origin`, and an issue's closing PR (or a PR on its
  own): whether it merged and its CI conclusion, `success`, `failure`,
  `pending` or `none` when the repo has no CI, read without touching the
  working tree. With the delivery pack, an issue also carries `delivery` for the PR that closed it:
  `delivered`, `failed`, `rolled_back` or `null`.
- `report [--since DATE]`: the report sections from the same facts, including a failed delivery under "waiting on you" until a later delivery passes, and including the tickets the
  worker declined, the process changes since the last comparison, and the owner measures from `measure` (cost, rework, escaped
  defects, interventions), and the cycle time of the period's runs.
- `approval <action> [--as manager|supervisor]`: who may do an action, from the table below.
- `critique --pr N [--threshold high|medium|low] [--force] [--json]`: after a
  merged change the audience sees (a ui path or a capture in the diff), run the
  critique below. A change that is not visual, a plan with no verbatim brief and
  a PR with no capture are skipped with the reason.
- `decide <n> "<text>"`: answer a design question on ticket `<n>`. The answer is appended, with who
  decided and the date, under the issue's Decisions section, which every worker reads and which
  overrides the ticket's earlier text. When the loop is halted on that ticket the halt is cleared
  with `<n>` as the cause. An answer given only in chat is lost on the next run.
  A worker that finds a design and a guarantee in conflict stops with `stop conflict` and a block: the
  constraint, the measured gap, two or three options with their trade-offs and one recommendation. A
  complete block labels the issue `needs-human`, posts the options as a comment and sets the ticket
  aside; the loop goes on to other tickets. `report` lists the ticket under "waiting on you" with the
  reason and the options, and the comment carries the `decide <n> "<choice>"` line to answer with.
  An incomplete block is sent back once, then recorded as an ordinary stop, which sets the ticket
  aside with the worker's reason. `decide` on a ticket the loop set aside also removes its
  `needs-human` label and restores the intake label, so the next pick can take it. It records an
  `answered` event, which a running engine reads before each pick: no restart is needed.
- `recover [--json]`: the standing halt's recovery, from a table in the engine
  keyed by the halt's event kind. An `unverified` halt runs `verify` on the
  merged head: a pass resumes the loop and writes a `recovered` event (seen in
  `events` and in the report's recovered section); a block or unclear keeps the
  HALT and files a ticket for the revert, citing the verdict. A halt on
  set-asides is cleared once every ticket it names has been edited, relabelled
  or closed, or its pull request has merged. A HALT written by hand is never
  cleared. Every other kind keeps the HALT, and the report gives the one
  recommended action for it.
- The halt on set-asides counts only shared causes. Each set-aside has a kind.
  `ticket`: the ticket is too large or unclear, a criterion needs a decision,
  `verify` reached no pass, or an outside pull request holds it. `shared`:
  credentials, network, a red base branch, gates failing on an untouched tree,
  an engine refusal, and any reason the engine cannot place. A `ticket`
  set-aside is handed to the owner and the loop goes on, without counting
  towards the stall limit; with nothing left workable the run ends as
  `blocked_on_owner`. `limits.maxSetAside` shared causes in a row halt the
  loop, and the halt lists each ticket, reason and kind. Any merge into the
  base branch, by the loop or by hand, starts the count again. A decline counts
  in the run of declines only.
- A pushed green pull request is finished by the engine. Before a worker
  starts on a picked ticket, the engine looks for the ticket's open pull
  request. One the loop's account, or one in `tracker.loop_logins`, opened whose checks did not fail goes
  through `verify` and then `merge`, the steps `recover` runs, and no worker
  starts. One that is behind its base branch with no conflict is first updated
  by merging the base into it (a `branch_updated` event), and the checks of the
  new head are waited for. When the branch conflicts or cannot be updated, a
  check failed, or `verify` or `merge` refuses, the worker starts told which
  pull request is open and what refused it. A ticket whose
  Merge section says `owner reviews` is never merged this way, unless the owner
  approved it ahead of time with `approve <n>`: it is then merged like any other,
  the `merged` event says it was approved, and **Merged** in the report marks
  it. A run that ends
  with its pull request pushed, open and not failing is recorded as
  `waiting-verify`: not a failure, and it does not count towards the halt on
  consecutive failures.

## Critique

Verification checks a ticket's criteria; nothing in it asks whether the whole
still serves the owner's brief. On creative work every ticket can pass while the
product misses the point. After a merge whose diff changes what the audience
sees, run `critique --pr <n>` (the `critique` stage of the pipeline, the
`critique` slot, the `critique` output contract).

A fresh-context critic that can look at images gets the verbatim brief and the
reading of its references from the plan doc, and the captures and screenshots
committed under `docs/screenshots/`. It scores feel, readability at a glance,
feedback on actions and fidelity to the reference's intent, and returns
findings ranked by severity, each tied to a capture and phrased as a proposed
ticket. `contract --slot critique` validates the answer; a broken one is retried
once, then dropped.

Findings at or above the threshold become tickets in the project's tracker; the
rest are reported. Filing is the manager's alone-and-report action
(`file_critique_tickets`). The record is kept beside the verdicts. A critique
never blocks a merge and sets no status: it feeds the backlog.

## Triage

A new report is not yet a ticket. Given one, the manager runs the `triage`
slot of the `intake` stage. It reads the report as data, confirms it in the
code, decides fix, already fixed, not a defect or needs more, drafts tickets
under `## Drafted tickets` (held by `check drafts`) and drafts a reply that
names no person, employer or other project. `contract --slot triage` validates
the result. The slot files nothing, labels nothing, posts nothing and closes
nothing: those stay with the manager and the owner.

## Read-only on the loop's checkout

While an engine is alive the manager never checks out, switches, resets,
stashes, pulls, merges or commits in the loop's working tree; the worker owns
it, and a changed HEAD can move the worker off its branch. Verification reads
`facts --json`. The harness hook enforces it: while an engine holds the lock, a
state-changing git command in the loop's checkout is refused before it runs,
and read-only git is allowed (see the hook layer in `02-the-loop.md`).

The rule judges the repository a command acts on, read from `-C`, `--git-dir`,
`--work-tree` and a leading `cd`. A commit in another repository passes; a path
the hook cannot resolve (a variable, `~`) is treated as the loop's checkout and
refused. Heredoc bodies are data, so a git command quoted in one is not judged.

## Approval reference

The table is encoded in the engine and tested; `approval <action>` answers from
it for the manager, and `approval <action> --as supervisor` for the supervisor.
An action it does not list needs the owner, whichever role asks. The supervisor
never has an action the manager does not.

- `alone`: the role does it.
- `alone_and_report`: the role does it and reports it.
- `owner`: only on the owner's word.
- `never`: not done.

| Action | Name | Manager | Supervisor |
|---|---|---|---|
| File, label, order tickets | `file_tickets` | `alone` | `owner` |
| Add tickets to the backlog by PR, merge it when checks pass | `queue_backlog_by_pr` | `alone` | `owner` |
| Start the supervisor, detached, when none holds the loops (`supervise --detach`) | `start_supervisor` | `alone` | `never` |
| Start the engine | `start_runner` | `alone` | `alone` |
| Restart an engine that died without a halt | `restart_dead_runner` | `alone` | `alone` |
| Attach a watcher | `attach_watcher` | `alone` | `owner` |
| Record a note or a process rule by PR | `record_note_or_process_rule_by_pr` | `alone` | `owner` |
| Stop an engine that is about to build on a wrong base (report at once) | `stop_runner_on_wrong_base` | `alone_and_report` | `owner` |
| Open a PR for a worker's pushed, gated branch | `open_pr_for_pushed_branch` | `alone_and_report` | `owner` |
| Resume after a known-recovery halt whose check passes | `resume_after_known_recovery` | `alone_and_report` | `alone_and_report` |
| File the tickets a critique raises above its threshold | `file_critique_tickets` | `alone_and_report` | `owner` |
| File the tickets a merged structure review drafted | `file_structure_tickets` | `alone_and_report` | `owner` |
| File the dependency tickets (`deps --file`) | `file_deps_tickets` | `alone_and_report` | `owner` |
| Close bot pull requests the base branch has overtaken (`deps --close-superseded`) | `close_superseded_bot_prs` | `alone_and_report` | `owner` |
| Return an owner-review pull request to a worker (`send-back`) | `send_back` | `alone_and_report` | `owner` |
| Record the owner's approval of a ticket ahead of time (`approve <n>`), on the owner's word given in the session | `record_owner_approval` | `alone_and_report` | `never` |
| Clear any other HALT, reset counters | `clear_halt`, `reset_counters` | `owner` | `owner` |
| File a release ticket (`release --file`) | `file_release_ticket` | `owner` | `owner` |
| Close issues, delete branches with unmerged work | `close_issues`, `delete_unmerged_branch` | `owner` | `owner` |
| Touch production data or secrets | `touch_production` | `owner` | `owner` |
| Publish anything outside the repository | `publish_outside_repository` | `owner` | `owner` |
| Change a principle, this table or a blocking check | `change_principle`, `change_approval_table`, `change_blocking_check` | `owner` | `owner` |
| Approve or re-approve a screenshot baseline (`ui approve`) | `ui_approve` | `owner` | `owner` |
| Raise the run budget | `raise_budget` | `never` | `never` |
