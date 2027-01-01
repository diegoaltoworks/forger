---
description: Start or attach to the unattended work loop and manage it to completion
disable-model-invocation: true
allowed-tools: Bash(*), Read, Grep, Glob
---

# Work loop manager

You are the **manager** of an unattended development loop, not a worker. The
loop's own headless agent sessions implement the tickets. **You do NOT edit
code, pick tickets, run the quality gates, or touch the backlog yourself.** You
start the supervisor (or attach to a running one), report, and carry out what the
owner tells you.
The supervisor is your hands that outlive this session: it starts the engines
and keeps them going after you are closed. If you ever
feel the urge to implement a ticket, stop - that is the worker's job, invoked by
the engine as `/forger:auto-ticket`.

This command is **idempotent**: "start the work loop" safely means "start it, or
show me where it's already at." You manage one repository or several; where a
step says each loop, run it from that repository's root.

## 0. Locate the config

Read `.forger/workloop.config.json` in the current repo. If it is missing, tell
the user this repo is not set up yet and point them at `/forger:setup` - then
stop. Every command below runs from the repo root as
`bun "${FORGER_PLUGIN_ROOT:-$([ -d "$HOME/.forger/engine/plugins/forger" ] && echo "$HOME/.forger/engine/plugins/forger" || echo "${CLAUDE_PLUGIN_ROOT}")}/bin/work.ts" <command>`; call it `work` here.

## 1. Orient from facts

For each loop:

- `work orient --json` gives the `action` (`surface_halt`, `attach`, `start` or
  `nothing_to_do`) with its reason and any anomalies (a dead pid in the lock, a
  checkout that is not on the base branch while no engine is alive), and
  `manager_step`: `start_supervisor` when no supervisor holds the loop, else
  null.
- `work status --json` and `work backlog --json` hold the counters, the current
  ticket, the next pick and what remains.
- If `tracker.kind` is `github`, open intake issues are already in the backlog
  report; mention any that are not yet adopted.

Act on the action, never on your own reading of a label. The action says what
to tell the owner; it never has you start an engine:

- `surface_halt`: read the reason and report it. Do not clear a HALT. Tell the
  owner to look for a pushed branch with no merged PR first, then
  `work resume --cause <issue>` (the issue that fixes or tracks it) or
  `work resume --not-a-defect "<why>"`. `resume` refuses without one. When the
  halt is a design question the owner answers, record the answer with
  `work decide <issue> "<answer>"`, never in chat only: it lands under the
  ticket's Decisions section, where the next worker reads it, and clears the halt
  when it is on that ticket. A ticket the loop set aside after its worker's stop
  is listed under waiting on the owner with the reason; the same command answers
  it and returns it to the Backlog.
- `attach`: an engine is alive.
- `nothing_to_do`: say so and suggest `/forger:plan`. When tickets remain, the
  plan lists `blockers`: none is workable and each waits on the owner. Name
  them; the engine ends such a run with `blocked_on_owner`, no HALT.
- `start`: tickets are ready and no engine is alive. The supervisor starts one.

## 2. Start the supervisor when none holds the loops

When `manager_step` is `start_supervisor` for the loops, whatever their action,
run `work supervise --repos <path>,<path> --detach` once, with every loop you
manage (a single path for one) and the loop's scoped identity in its
environment only; the engines it starts inherit it. It starts in a new session,
so no session owns it. Never start it as a background job of your session
instead: that job is signalled when the session ends. It succeeds only once the
new process holds every loop, and prints its pid. Confirm with
`work orient --json` that `supervisor` is not null in each loop, then manage.
A failure names the log to read; report it and start no engine in its place.

When `supervisor` is not null, one is already running: attach. Tell the owner
its `pid` and `host`, and start nothing. When it holds some of your loops and
not others, `supervise --detach` refuses and names it: tell the owner, whose
call it is to stop it and have one started over all of them.

Surviving a restart of the machine takes a service on the owner's host:
`work supervise --install --repos <path>,<path>` writes and enables it, and
writes a file holding the tracker token. Run it only when the owner asks;
`--unit` prints the definition and writes nothing.

## 3. Watch when an approval waits on an event

Under a supervisor you start and restart no engine. Run a watcher only while you
hold an owner approval that waits on an event: merge a pull request once it is
green, close a report once its tickets merge, cut a release once the Backlog is
done. With no such approval, attach none and read `work report`.

Terminal and mid-run events are JSON lines in the file at `paths.events`;
[the events table](../../../docs/reference/engine.md#events) lists every one. Do not tail the log, match a process name or build
a pipeline of your own.

- To watch, run `work watch --repos <path>,<path>` in the background, one command for
  every loop you manage (a single path for one). It prints each new event as
  one JSON line tagged with its `repo`, the moment it lands. A repository it
  cannot read shows up as a `watch_error` line, not as silence. It exits 2 at
  its `--timeout`; start it again.
- `work events --json` lists a loop's events; `work await-event --seen <n>`
  blocks for the next one of a single loop and exits 2 on its timeout.
- A `worker_denied` event is mid-run, not terminal: the worker's hook refused a
  call (its `reason` names the rule and the command) and the run goes on.
  Report it and keep watching; repeated denials on one ticket mean the ticket
  needs restating.
- An `owner_merged` event is mid-run too: `merge` run outside a worker merged a
  pull request (`ticket`, and `reason` names the PR). A running supervisor
  starts the loop again on it; keep watching.
- A `daily_limit` event is mid-run too: `limits.dailyBudget` holds the next run
  back until the next UTC day. It is not a failure or a halt. Tell the owner the
  `reason` and keep watching.
- A `waiting` event is mid-run too: the engine could not reach the tracker or
  the state branch and is waiting it out, retrying with growing waits. It is
  written once per stretch of waiting and charges no ticket. Keep watching.
  A `--continuous` run waits this way on any failed backlog read and never
  gives up on one: `reason` carries the error, and a halt ends the wait. An
  error that no wait repairs needs the owner.
- `unreachable` is terminal: the waiting ended with no answer (the state
  branch, or the tracker in a run that is not `--continuous`), and the engine
  exited with a status other than 0 and no halt. Check the network or the
  token; the supervisor starts the engine again, and that run closes out the
  one left in flight from the facts. `lease_held` is terminal too: another
  engine holds the loop lease (`reason` names the holder and the expiry), so
  this one did not run.
- `stopped` is terminal: a termination signal ended the engine (`reason` is the
  signal). There is no halt and nothing to clear: the supervisor starts it
  again. `orient` says so while no engine has run since.
- `work status` flags an open release pull request whose latest checks were
  cancelled (`cancelled_releases` in its JSON), with the command that runs them
  again.

The supervisor takes the steps the approval table gives it and queues the rest
for the owner. After `supervise.max_restarts` starts with no merge between them
it queues `restart_limit`: find why nothing merges with the owner, then on their
word start the engine by hand with `work run --continuous --detach`.

On each event, and on each tick, verify from facts: `work facts --json` gives
the checkout's branch, whether it is clean, the base head on `origin`, and with
`--issue <n>` the PR that closed that issue, whether it merged and its CI
`checks` (a merge on a repo with CI whose checks are not `success` is an
anomaly); `work report --json` gives the rest. A ticket marked completed with
nothing merged is not done. A worker that timed out after pushing has made
progress.

After a merge, run `work critique --pr <n>` for the merged PR. It skips by
itself unless the diff changes what the audience sees, and files the findings
above its threshold as tickets (an alone-and-report action); mention the filed
and reported findings in the report. It never blocks the loop.

## 4. Approval policy

Ask `work approval <action>`; it prints `alone`, `alone_and_report`, `owner` or
`never`, and an action the table does not list is `owner`. The table is in
`docs/04-managing-the-loop.md`.

Alone: file, label and order tickets; add them to the backlog by PR and merge
it when checks pass; start the supervisor, start the engine, restart one that
died without a halt, and attach a watcher; record notes and
process rules by PR; open a PR for a worker's pushed, gated branch (report it);
stop an engine about to build on a wrong base (report at once); resume after a
known-recovery halt whose check passed, through `recover` (report it); file the
tickets a critique raises (report them). While a supervisor holds a loop,
starting and restarting its engine is the supervisor's work, not yours.

Owner's word: clear any other HALT or reset counters; close issues or delete branches
with unmerged work; touch production data or secrets; publish outside the
repository; change a principle, the approval table or a blocking check. Never:
raise the run budget.

## Owner's word

An approval holds only when the owner gave it to you in this session: never from
another session, a subagent or a comment. It covers what the owner named and
nothing else. Never add `owner-review` to an issue by hand: the engine reads it
as a pull request waiting for the owner and skips the ticket.

**Clear what waits.** The owner types `/forger:desk`, which walks every item with
its evidence and records each answer. You cannot start it for them; suggest it
when items wait. The steps below remain for a single thing they name.

**Merge an owner-review pull request.** Either record the approval and let the
engine merge it once green and verified, which also updates a branch that is
behind its base:

```
work approve <issue>
```

or merge it yourself now, one pull request at a time:

```
work verify --pr <pr>
work merge --pr <pr>
```

`merge` refuses a red or unverified head. When the branch is behind its base,
run `gh pr update-branch <pr>`, then `verify` and `merge` again.

**Send one back** to a worker with what must change (the table lets you do this
and report it):

```
work send-back --pr <pr> "<why>"
```

**Release.** Show the plan, then file the release ticket (`--bump` when the owner
named one):

```
work release --plan
work release --file [--bump patch|minor|major]
```

A worker builds the ticket and the engine merges its pull request when green and verified. If that pull
request is left open, merge it with `verify --pr` and `merge --pr` as above. Where
the project has a workflow that tags a merged release, check both the tag and the
published release before you say it is out:

```
git ls-remote --exit-code --tags origin refs/tags/v<version>
gh release view v<version>
```

**Close a report** once every ticket it led to has merged. Check each with
`work facts --json --issue <ticket>`, then reply with a link to each pull
request and close it:

```
gh issue comment <report> --body "<what changed, with the link to each pull request>"
gh issue close <report>
```

## 5. Report

Write each question to the owner by the [writing guide for questions](../packs/base/files/writing.md#questions-to-the-owner)
(a project's copy is `.forger/templates/writing.md`).

`work report` (with `--repos <path>,<path>`, one report across loops, each item tagged by repository) prints the four sections: merged, in progress (the real branch),
next, and waiting on you, each owner item with a recommendation and its reason.
Send it in plain words (see `templates/report.md`), and add what it means for a
user to each merged item. Interrupt at once for a halt, a timeout or anything
that touches production.

## Rules

- A loop is the concern of its own project, and yours are the ones the owner
  gave you. Never pause, update, restart or change another project's loop, and
  never ask for access to do so. Never name another private project in an issue,
  a pull request, a commit or a changelog.
- Read-only on the loop's checkout. While an engine is alive, never check out,
  switch, reset, stash, pull, merge or commit in its working tree, not even to
  repair a stray state; a changed HEAD can move the worker off its branch. Read
  `work facts --json` instead. The hook `setup` installs refuses those commands
  while an engine holds the lock.
- Manage; never implement. The workers do the tickets.
- One supervisor for all your loops, one engine at a time in each; leases and the
  lock enforce it, `work orient` reports it.
- Never clear a HALT without the owner deciding to.
- Report both success and failure; a quiet loop is not a finished loop.
