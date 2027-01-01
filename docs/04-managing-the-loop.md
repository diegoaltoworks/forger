# Managing the loop

The manager is the interactive session that works with the owner, and the
primary way in. The supervisor is a process with no AI in it: the manager's hands
that outlive it
([ADR 0024](adr/0024-the-supervisor-is-a-process-and-the-manager-is-a-session.md)).

<p align="center">
  <a href="../assets/diagrams/forger-events-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/diagrams/forger-events-dark.svg">
      <img alt="The loop writes each step to an append-only event log that the supervisor and the manager read, and the owner's answers reach the log through the manager." src="../assets/diagrams/forger-events-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="../assets/diagrams/forger-events-light.svg">light</a>, <a href="../assets/diagrams/forger-events-dark.svg">dark</a></p>

The loop writes each step to an append-only event log. The supervisor and the manager read it. The supervisor restarts the loop and tells the owner when input is required, and the owner's answers reach the log through the manager.

## The supervisor

### Who starts it

When `orient --json` answers `manager_step: start_supervisor`, no supervisor
holds the loop, and the manager starts one: `supervise --repos PATH,PATH
--detach`, one for every loop it manages. The process outlives the manager's
session. The command prints how it started and its pid once it holds every loop,
and refuses while a supervisor holds any of them, naming the holder.

<details>
<summary><b>What <code>--detach</code> starts</b></summary>

`supervise --detach` and `run --continuous --detach` share one rule.

- On Linux, the process gets a systemd scope of its own, so stopping the scope of
  the terminal or agent host that started it leaves it running. This needs
  `systemd-run --user --scope` to work, and a caller already inside the user
  manager or lingering turned on.
- Otherwise it gets a new session and process group. The command says why. A new
  session stays in the caller's cgroup, so stopping the caller's scope ends it.
- Without lingering, the user manager and its scopes stop at the last logout. A
  caller outside the user manager therefore keeps a plain session, and the output
  names `loginctl enable-linger`. Forger does not run it.

</details>

### What it does alone

`supervise --once [--repos PATH,PATH]` is one tick of the supervisor, over those
repositories or the current one. For each loop it starts the engine, restarts
one that died without a halt, or runs `recover`, as far as the approval table
lets the supervisor. It also runs `verify --pr N` (when the head has no verdict)
and then `merge --pr N` on each open ticket pull request whose checks are all
green and that needs no owner review, so finished work lands when the engine did
not pick that ticket again; `merge` still refuses without a passing verdict.
`status` and `orient` list those pull requests, owner-review ones included, with
how long each has been green and its verdict. Everything else it queues for the owner: a halt or a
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

`status` and `orient` also list a supervisor on this host that shares the scope
of the session that asks: it stops when the host ends that scope. Stop it, then
run `supervise --detach` again. A `forger-` scope or a service is no anomaly.

`send-back --pr N "<why>"` returns an owner-review pull request to a worker. It
records a `sent_back` event, which wakes the supervisor, and withdraws an
approval given ahead of time. A pull request sent back goes to a worker before
anything merges it, even when the ticket is approved again. Never move the
`owner-review` label by hand: `orient` names an issue that carries it with no
open pull request, which the engine skips.

`merge` decides whether a pull request waits for the owner from the pull
request itself: every issue its head branch or a closing reference names, read
from the tracker as it is then. The caller's environment plays no part. One of
them that says owner reviews holds the pull request until an approval is
proved. `approve` records the approval as a comment on the issue, and
`send-back` records the withdrawal the same way, beside the Decisions entry
each writes. An approval counts only when the tracker names its author and
that account may approve: the repository's owner, or an account in the
config's `owners`. A Decisions entry written in the old form counts only when
the issue's edit history shows such an account wrote it. A withdrawal counts
from anyone, since it can only hold a pull request back. On a tracker other
than GitHub no approval can be proved, so the owner merges.

### What it tells the owner, and when

Both forms tell the owner what they leave for them. A `halt`, a `timeout`, a
`start_failed`, a `restart_limit` and a `drafts_not_filed` are told at once.
`drafts_not_filed` means the drafted tickets of a merged structure review did
not all get filed. The rest go together as a
digest, at most once per `supervise.digest_minutes`, and the digest is the
**Waiting on you** section of `report`. Telling is a comment on the loop's
status issue and, when `supervise.notify_command` is set, that command with the
text on its standard input. A loop whose backlog is a local file has no status
issue, so only the command reaches its owner.

Each item told is recorded as an `owner_told` event with its kind, ticket and
text, and is not told again until it changes or what it was about has ended
(the halt is cleared, the ticket is picked again). After a halt ends, the
supervisor adds one comment that the loop runs again, so the last comment does
not read as an open halt. A failed notify command is
logged and stops nothing; the item counts as told when the comment was written.
Environment values and tokens are removed from the text before it is sent,
logged or recorded.

### Its settings

The `supervise` block of the [config](reference/configuration.md) holds
`interval_seconds`, `max_restarts`, `digest_minutes` and `notify_command`, per
repository.

### How to keep it alive

`supervise --install --repos PATH,PATH` makes the supervisor survive a restart
of the machine: it writes a systemd user unit on Linux or a launchd agent on
macOS, writes the environment file it reads, and enables the service. A halt is
still respected: the service only restarts the supervisor, which starts no
engine while a halt stands. It prints the names it wrote to the environment
file, never a value, and how to check the service. It refuses to replace a
definition of that name that differs unless you pass `--force`.
`supervise --uninstall --repos PATH,PATH` disables the service and removes both
files.

On Linux it also says whether lingering is on for your user. Without it the
user manager stops when you log out and starts no unit at boot. It prints the
command that turns lingering on and does not run it: that is a system setting.

`supervise --unit --repos PATH,PATH` prints the same definition and writes
nothing, and when a loop uses the docker sandbox it prints a container command
with a restart policy, which `--install` does not run.

The definition reads its environment from `~/.config/forger/supervisor.env`.
That file sets the plugin folder (`FORGER_PLUGIN_ROOT`), a `PATH` that finds
`bun`, `git` and `gh`, the model credential, the tracker token and, when set,
`GIT_SSH_COMMAND`, all taken from the environment you run `--install` in. It
holds a secret, so it is readable by its owner only and `--install` refuses to
write it inside a repository.

A supervisor started with `--detach` does not come back after a restart of the
machine until a manager starts it again. `status` and `orient` say when a
supervisor holds a loop, with its process id.

After a crash or a reboot, `status` marks an in-flight run whose process is gone
as stale. `orient` then closes it out: a run whose pull request merged is
recorded as merged, one with no live process and no merged pull request as
interrupted, and an engine lock naming a dead process is cleared. It prints one
line per entry it cleared (`--json`: a `cleared` list) and never touches a run
whose process is alive.

## Updating forger

`/forger:update` updates one project under its own loop. When the engine must
move, it runs `install --restart`, which does this:

1. Pauses this project's loop, so the ticket in progress ends first.
2. Stops the supervisor.
3. Updates forger and upgrades the project's packs.
4. Clears only the pauses it made. A halt that stood before stays.
5. Starts the supervisor again, an installed service through its service
   manager. For a loop that had no supervisor, it starts the engine.

It changes nothing when the engine folder must move and another project's loop
or supervisor runs from it, or when this supervisor also runs another project. In that case,
give the project [its own engine version](reference/install.md#one-engine-version-per-project).
`--restart` never moves a project that names a version: change the tag, install
it and run `/forger:update` there.

`install --restart --dry-run` prints the steps and changes nothing. The
[install reference](reference/install.md#update-under-a-running-loop) has the
full behaviour.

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

### Another project's loop

A loop is the concern of its own project. A manager never pauses, updates,
restarts or changes another project's loop, and never asks for access to do so.
It never names another private project in an issue, a pull request, a commit or
a changelog. An update it starts is the
[one-project update](reference/install.md#update-under-a-running-loop).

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
  Add the label with a comment to stop the loop from anywhere; remove it to resume.
  The issue body is a generated status view. It shows:
  - whether the loop is running, idle or halted
  - a link to each ticket in flight, and to the ticket of the last merge
  - the time of the next check, when no ticket is ready and a supervisor holds the loop, or when the daily limit is reached

  The engine writes the body when a run starts or ends, after a merge, at a halt or a resume, and when it stops because no
  ticket is ready. It writes only a text that changed, and at most once a minute, so a change can show a minute late. An engine
  that ends inside that minute waits for it before it exits. A failed write is logged and stops nothing.
- The loop lease, when the state lives on the branch. `orient` reports it: a live lease held by another machine is the
  reason not to start, and a stale lease of this machine is an anomaly the next start clears. Restarting an engine
  needs no wait: a stop by SIGTERM or SIGINT releases the lease, and a lease left by a killed engine on this machine
  is taken over at once. A stop by SIGTERM or SIGINT first ends each running worker's process group, with the same
  grace as a HALT, and only then releases the lock. `status` lists a worker of the repository that is still alive while
  no engine is, with its pid and ticket and the command that ends it.
- The base branch against its remote. `orient` lists a gap as an anomaly while no engine is alive, and a checkout with
  an uncommitted change besides the engine's runtime files by path; `run` closes the gap as
  [Before the first pick](02-the-loop.md#before-the-first-pick) tells.
- Whether git can reach the remote. `orient` runs `git ls-remote origin <base>` once; when it fails, the anomaly
  `remote_unreachable` names the URL used and git's first error line, and the supervisor starts no engine while it
  stands and tells the owner once. A host alias from `~/.ssh/config` set as the remote's URL is the usual fix; forger
  never changes the URL, the SSH configuration or the agent, and never tries keys itself.
- The hooks gate. A repository set up before a gate existed fails it on a clean base branch, and a worker would
  spend an iteration to find out. `orient` lists it as an anomaly and `run` refuses to start; both name the fix,
  `setup`, which keeps the config and adds what is missing. Setup refuses on the base branch: switch to a branch
  (`git switch -c forger-setup`), run `forger setup`, review what it wrote, commit it, open a pull request and merge the pull
  request. Setup also refuses while a running Engine or a supervisor holds the repository, so stop them first.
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
   both a ticket and a process change (step 8).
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

When that account is one of the loop's, such as an earlier login of the loop, the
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
  folder. Under the host sandbox it starts in a systemd scope of its own, or else
  a new session and process group. `orient` and `status` show which, with the
  scope's unit.
- A background job of a session is not enough: it is signalled when the session
  ends, and the loop stands idle. An engine ended by a termination signal records
  a `stopped` event with the signal. It is no halt: the supervisor starts the
  engine again, with no `resume`.
- Record the engine's real process id, not its launcher's.
- While an engine is alive the manager never changes the loop's working tree (no checkout, reset, stash, pull,
  merge or commit); it reads `facts --json` instead, and the hook refuses the attempt
  ([the hook layer](reference/safety.md#the-hook-layer)).
- Under a supervisor the manager starts and restarts no engine, except on the
  owner's word after `restart_limit`. It runs one watcher, `watch --repos`, over
  every loop it manages only while it holds an owner approval that waits on an
  event (merge when green, close once merged, release when the Backlog is done);
  with none, it runs none and reads `report`. The watcher follows
  the terminal and mid-run [events](reference/engine.md#events), and reads event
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
repo with CI, is an anomaly: something merged red or did not wait. The engine
makes the same check after every run and halts with `merged_red`, or `unverified` when the PR head has no passing verdict.
A halt with a known, checkable recovery is recovered by `recover`; see below.
A halt that says `CI did not run` has none: only the repository's Actions settings can end it.
The base branch should require the `forger/verify` status that `verify` sets,
so GitHub refuses such a merge before it lands; `orient` reports a base branch
that does not, and `setup` adds the check when its token can change the branch
protection.
The worker's hook records each call it refused as a `worker_denied` event, with
the ticket, the rule and the command. It is a mid-run event: `events --json`
lists it, and `await-event` and `watch` wake on it, but the run goes on. Report it; denials
repeated on one ticket mean the ticket or the process tells the worker to do
something it may not. `measure` counts them by rule and by ticket (`worker_denials`).
`verify` and `merge` refuse a changed engine checkout (an `engine_changed` event that halts the loop) and refuse a worker (a `worker_denied` event under `engine-verifies`); `measure` counts the denials. The rules are in [`reference/engine.md`](reference/engine.md#verifying-a-pr).
`verify` finds a PR's ticket from a `Closes #n` line in its body, then from a
`feat/issue-<n>` branch (on a local tracker, `feat/<ticket-id>`). The line may
also name the issue as `<owner>/<repo>#n` or by its full URL, if the repository
is the PR's own. A PR the manager opens for itself carries `Closes #n` or an `## Acceptance` section of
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

**Pushes and CI runs** lists each ticket with a run in the period, most runs
first: the pushes to its branch and the GitHub Actions runs they started. A
push that started no run is not counted. The section says when the run list was
cut at its limit.

To clear what waits, the owner types `/forger:desk` in a session at the
repository. It shows the list of `desk --json` as an overview, by severity and
likely agreement. The owner answers the easy group in one answer and each other
item on its own. The session records each answer with the command the item
does not: the answer is the owner's, given in that session.

Interrupt at once for a halt, a timeout or anything that touches production.
When the backlog empties, stop the cadence with a final list of owner items.

## 8. Retrospect and refine

After a halt, a timeout, a misbuilt ticket or an owner correction, and
periodically: run the refinement loop in `05-refining-the-process.md`.

A failure seen is added to [the failure catalogue](06-failure-catalogue.md),
which describes the steps.

To see which skill ran in which slot of a run, read its `plan` in `status --json`
while it is in flight, or the per-ticket plan lines of `measure` afterwards.

Every fact and decision in these steps comes from a command, so a session does not
improvise them; [the command reference](reference/commands.md) lists each one with its
flags. After a merged change the audience sees, `critique --pr <n>` runs the critique
slot, and a new report that is not yet a ticket goes to the triage slot; both are
told in [the skill slots](reference/skill-slots.md).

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
| Verify and merge a green ticket pull request the engine did not pick, never an owner-review one (`verify --pr`, `merge --pr`) | `merge_green_ticket_pr` | `alone` | `alone` |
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

### Pausing the loop and knowing when it is safe

`halt` writes the HALT file and returns; the Engine stops after the workers it is running. `halt --wait` blocks until the Engine named in the lock has exited and prints the ticket it was on and how that run ended, so the checkout is then safe to touch. It exits 1 if the Engine is still alive after `--timeout` seconds, and returns at once when none is alive.
