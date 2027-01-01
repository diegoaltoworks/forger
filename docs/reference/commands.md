# Commands

The slash commands a person or the loop runs, and the engine CLI behind them.

<p align="center">
  <a href="../../assets/diagrams/forger-commands-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../assets/diagrams/forger-commands-dark.svg">
      <img alt="The loop's steps, each with the forger command that runs it." src="../../assets/diagrams/forger-commands-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="../../assets/diagrams/forger-commands-light.svg">light</a>, <a href="../../assets/diagrams/forger-commands-dark.svg">dark</a></p>

A command written `forger <name>` is the engine's command line, typed in a terminal. A command written `/forger:<name>` is typed in a session. A command written `/forger:auto-<name>` is started by the loop. Typing the engine's commands is covered in [Using forger directly](using-forger-directly.md).

## Command surface

The commands split on one axis - **who invokes them** - and the naming encodes
it. Most commands without the infix are human entry points and carry
`disable-model-invocation`, so a person fires them; `/forger:verify` and `/forger:critique` are the exception, since the engine starts them. The `-auto-` infix marks self-regulating commands the
loop drives with no human in the turn. All share the `forger:` prefix, so
typing `/forger` in the harness surfaces the set.

### Human entry points

| Command | Role |
|---|---|
| `/forger:setup` | **Onboarding**: scaffolds `.forger/`, picks the tracker and creates the intake label. |
| `/forger:plan` | **Interactive planner**: interviews you, then writes a plan doc, tracker issues and queued tickets. |
| `/forger:work` | **Manager**: starts or attaches to the loop, watches it and reports, and never implements. |
| `/forger:desk` | **Desk**: walks you through everything that waits for you and records each answer. |
| `/forger:retro` | **Refinement**: turns a signal from you into a rule, a process change or a drafted upstream issue. |
| `/forger:verify` | **Verifier**: judges a pull request against its ticket's acceptance criteria in a fresh context. |
| `/forger:critique` | **Critic**: compares the captures of a visual change against your verbatim brief in a fresh context. |
| `/forger:update` | **Updater**: carries a set-up repository through an update of forger. |

**`/forger:setup`.** Scaffold `.forger/`, pick the tracker, and create the intake label. Idempotent; never overwrites.

**`/forger:plan`.** Grounds itself in the repo, scopes the session, interviews you in rounds, then crystallises a plan doc, tracker issues and queued tickets. Needs a human to answer.

**`/forger:work`.** Start (or attach to) the loop, watch it, report on completion or halt. Idempotent: "start it, or show me where it's at." Never implements.

**`/forger:desk`.** Show the owner everything that waits for them, grouped by severity and likely agreement, take one answer for the easy group, ask the rest one at a time, and record each answer with the command the item names. Needs the owner; never answers for them.

**`/forger:retro`.** Captures a signal verbatim, finds the cause from `measure`, writes a rule record or edits the project's own process by PR, and drafts an upstream issue for a lesson that holds everywhere.

**`/forger:verify`.** Judges a pull request against its ticket's acceptance criteria in a fresh context and records a verdict per criterion. The `verify` engine command starts it.

**`/forger:critique`.** Compares the versions of the captures of a change the audience sees against the owner's verbatim brief in a fresh context. The `critique` engine command starts it.

**`/forger:update`.** Carry a set-up repository through an update of forger, and no other one: when the project is behind, show the dry run of `install --restart`, ask you once and run it; when only this repository's packs are behind, upgrade the install, land the files by pull request and see `check` pass. It settles conflicts with you.

### Machine-internal

| Command | Role |
|---|---|
| `/forger:auto-ticket` | **Worker**: implements exactly one ticket and signals the engine. |
| `/forger:auto-plan` | **Autonomous planner**: turns a spec or ready issues into tickets with no questions. |

**`/forger:auto-ticket`.** Implements exactly one ticket end to end (claim, code, tests, gates, review, PR, merge) and signals the engine. The engine spawns the configured harness running this each iteration.

**`/forger:auto-plan`.** Turns a spec, phase doc, resolved wayfinder map, or `ready-for-agent` issues into tickets with no questions, so the loop can plan the next chunk unattended.

`/forger:work` never implements - it manages. The implementing is done by
the harness processes the engine spawns, each running
`/forger:auto-ticket`.

## The engine CLI

Commands come as slash commands and engine commands. A slash command is typed in a harness session: `/forger:work`. An engine command is typed in a terminal: `forger <command>`, once `forger link` has put the launcher on your path. [Using forger directly](using-forger-directly.md) says which a person types and why most never do.

```
$ forger status --json
```

The launcher runs the long path, `bun <plugin>/bin/work.ts <command>`, and exits with its exit code. Run every command from the repository root, so the engine finds `.forger/`. Inside a harness a command file names every engine call by the long path, as `${FORGER_PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/bin/work.ts`: a worker an engine started runs that engine (the engine exports its own root as `FORGER_PLUGIN_ROOT`, and the launcher honours it), any other session runs the plugin's own at `${CLAUDE_PLUGIN_ROOT}/bin/work.ts`; from a clone it is at `<clone>/plugins/forger/bin/work.ts`. Most commands take `--json` for machine-readable output.

`forger --help` lists every command in one line under a heading. `forger <command> --help` prints one command's flags and full text. The tables name each command and its main argument only.

```sh run
bun plugins/forger/bin/work.ts --help | grep -m1 'Getting started'
```

```output
Getting started:
```

### Run the loop

| Command | What it does |
|---|---|
| `run` | Runs the loop for N iterations, or until the backlog is done. |
| `status` | Shows whether the engine is alive, any halt, the counters, the current ticket and the next pick. |
| `version` | Prints the engine's version and plugin folder. |
| `halt` | Halts the loop by hand. |
| `resume` | Clears a halt and carries on. |
| `decide` | Records the owner's answer on an issue and clears the halt on that ticket. |
| `send-back` | Returns an owner-review pull request to the loop. |
| `approve` | Records the owner's approval of an `owner reviews` ticket ahead of time. |
| `reset` | Resets the state to start fresh. |
| `recover` | Recovers the standing halt when its recovery is known, and says the one action otherwise. |
| `worktree` | Creates a ticket's own worktree and branch from the remote base branch. |
| `gc` | Removes the worktrees, branches and records that merged tickets and dead verifies leave behind. |
| `rebase` | Rebases a ticket's branch on the current remote base branch and reports clean, conflict or error. |

**`run`.** Runs the loop for N iterations, or until the backlog is done with `--continuous`; `--detach` keeps it alive after the session ends, in a systemd scope of its own where the host allows one. `--ticket <n>` builds one named ticket and ends, for a CI job; see [one ticket in a CI job](engine.md#one-ticket-in-a-ci-job).

**`status`.** Shows the engine's pid and liveness, any halt, the counters, the current ticket and the next pick, says who can post the `forger/verify` check, and flags an open release pull request whose latest checks were cancelled. When `parallelism` is more than 1 and a worker slot is free beside a running worker, it says why: each waiting ticket with its reason and the ticket it cannot run beside, or that no other ticket is workable. The reasons are those of the scheduling rule, `set-aside` and `daily-limit`; `--json` adds this as `free_slots`. With `--json`, each in-flight run reports its ticket, worker pid and whether that pid is alive, and `current_ticket` names the oldest. The counters are global across runs, and a merge by any run resets the stall counter. It also names the engine version and folder this command runs from, the folder the running engine runs from when that differs, the engine the project's hook line resolves to and the version of the harness's forger plugin, a warning line when those versions are not one, and the forger version the project's packs were installed from, with `run setup --upgrade` when that is older than the engine; `--json` adds these as `engine`. It also names the engine version the project asks for, if it names one.

**`version`.** Prints the engine's version and the plugin folder it runs from, one per line; `--json` gives them as data. `--version` and `-V` with no value do the same, and `release --write --version V` still takes a value.

**`halt`.** Halts the loop by hand, with an optional reason. With `--wait [--timeout S]` it then blocks until the Engine named in the lock has exited and prints the ticket it was on and how that run ended; exit 1 if the Engine is still alive at the timeout, and it returns at once when none is alive.

**`resume`.** Needs `--cause <issue>` or `--not-a-defect "<why>"`, recorded with the failure.

**`decide`.** `decide <n> "<text>"` records the owner's answer under the Decisions section of an issue, with who and when; clears the halt when the loop is halted on that ticket. A worker that finds a design and a guarantee in conflict stops with `stop conflict` and a block: the constraint, the measured gap, the options with their trade-offs and one recommendation. A complete block labels the issue `needs-human`, posts the options as a comment carrying the `decide <n> "<choice>"` line, and sets the ticket aside while the loop goes on; `report` lists it under waiting on you. An incomplete block is sent back once, then recorded as an ordinary stop. On a ticket the loop set aside, `decide` also removes `needs-human`, restores the intake label and records an `answered` event, which a running engine reads before each pick, so no restart is needed. An answer given only in chat is lost on the next run.

**`send-back`.** `send-back --pr N "<why>"` returns an owner-review pull request to the loop: removes `owner-review`, records a `sent_back` event, comments why, and the next worker is told. Withdraws an approval given ahead of time. Until a worker pushes a new head, the supervisor and `merge` leave the pull request and its labels alone. Refuses a pull request that is not open or whose ticket does not say `owner reviews`.

**`approve`.** `approve <n>` records the owner's approval of an `owner reviews` ticket ahead of time, under the issue's Decisions section and as an `approved` event; the engine merges its pull request once green and verified. Refuses a ticket that does not say `owner reviews`, a closed or merged one, and a worker.

**`recover`.** Recovers the standing halt when its recovery is known and checkable, and says the one action otherwise. The recovery comes from a table in the engine keyed by the halt's event kind. An `unverified` halt runs `verify` on the merged head: a pass resumes the loop and writes a `recovered` event; a block or unclear keeps the HALT and files a ticket for the revert, citing the verdict. A halt on set-asides is cleared once every ticket it names has been edited, relabelled or closed, or its pull request has merged. A HALT written by hand is never cleared. Every other kind keeps the HALT, and the report gives the one recommended action for it. `--json` prints the result as data.

**`gc`.** Removes what merged tickets and dead verifies leave behind: the worktree and local branch of a ticket whose pull request merged and whose branch tip is that pull request's head, and the checkout of a verify whose process is gone, and each per-folder forger entry in the harness's plugin record whose folder no longer exists (the record is copied to a backup beside it first, other plugins' entries and entries whose folder exists are kept, and the count removed is printed). Prints one line per thing removed and one per thing kept with why. `merge` does the same for its own ticket. A worker's `merge` leaves both in place, and the engine removes them after the worker's run. A branch with commits beyond the merged head, a worktree with uncommitted changes and a checkout of a running verify are never removed. The verify checkout part also runs on its own: when `run` starts, and on the supervisor's tick at most once an hour, each removal logged as one line.

### Watch and report

| Command | What it does |
|---|---|
| `orient` | Says what the manager should do on arrival. |
| `supervise` | Runs the supervisor, which starts, restarts or recovers loops with no AI. |
| `watch` | Shows live status, or follows the [events](engine.md#events) of several loops. |
| `events` | Lists the terminal and mid-run [events](engine.md#events) so far. |
| `await-event` | Blocks until an event past the first N arrives. |
| `release` | Plans, files, writes and checks a release. |
| `deps` | Plans dependency bumps past a cooldown and files them as tickets; see [Dependency upkeep](#dependency-upkeep). |
| `report` | Reports across loops what merged, what runs, what is next and what waits on the owner. |
| `desk` | Lists everything that waits for the owner, and changes nothing. |
| `measure` | Reports runs, failures, time, cost, rework and escaped defects. |
| `retro` | Writes a rule record or an upstream issue draft from a captured signal. |
| `catalogue` | Lists the failure catalogue's rows and, with `--update`, syncs them with the tracker. |

**`orient`.** Says what the manager should do on arrival: surface a halt, attach, start or nothing; and to start the supervisor when none holds the loop. It names the engine version that runs and the one the project names. `--json` adds the anomalies and `manager_step` when no supervisor holds the loop.

**`supervise`.** The supervisor starts, restarts or recovers as the approval table allows, and queues the rest for the owner. `supervise --install` writes and enables the service that brings it back after a restart of the machine, and `--uninstall` removes it. `--repos PATH,PATH` keeps it running over those loops until `SIGTERM` or `SIGINT`; `--detach` starts it so it outlives the session, in a systemd scope of its own where the host allows one; `--once` takes one tick; `--unit` prints the service definition or container command that keeps it alive, and installs nothing.

**`watch`.** Shows live status, or follows the events of several loops. `watch --repos PATH,PATH` prints each new event, terminal or mid-run, as one JSON line tagged with its repository: it prints at once, reports a repository it cannot read, and exits 2 at its timeout. It reads event files, so it has no command line to match itself.

**`events`.** Lists the terminal and mid-run events so far. Reads the terminal-event file as data.

**`release`.** Plans the next version from the tickets merged since the current one, files the release ticket, writes the version and changelog entry, and checks the versions, the pinned tags and the entry's summary. See [releases](release.md).

**`report`.** Reports across loops: merged, in progress, next, waiting on the owner, the process changes since the last recorded comparison of two replays, and the measures. `--repos PATH,PATH` reports across several loops, each item tagged with its repository; `--since DATE` sets the period. It lists a failed delivery under waiting on you until a later delivery passes, the tickets the worker declined, the owner measures from `measure` (cost, rework, escaped defects, interventions) the cycle time of the period's runs, and for each ticket the pushes and the CI runs they started. When workers may run together, it also gives the share of the period's scheduling decisions for each reason, as `scheduling` with `--json`. `--from branch` leaves this out, because the decisions stay on the engine's machine.

**`desk`.** `desk [--json]` lists everything that waits for the owner: the report's waiting items, changed or missing screenshot baselines and open issues with no label, a halt first, then pull requests the owner reviews, then questions, then the rest. `/forger:desk` shows an overview of the list, then records the owner's answers. Each item has a `severity` (`high` for a halt, a P0 issue or an issue that other tickets wait for; `medium` for a pull request to review, a screenshot baseline or a `bug` issue; else `low`), a `kind`, the issue or pull request number where there is one, the question, the recommendation and its reason, an `evidence` list of links or paths, and an `answer` list of the commands that record each answer (empty when none does). A changed baseline lists its diff image once `check ui` has written it. It changes nothing, leaves the last-report marker where it is, and refuses a worker.

**`measure`.** Reports runs, failures by cause, time, cost, rework and escaped defects, and with a journeys file the share of merged PRs that changed a journey against upkeep. With `--opinions`, reports per installed opinion with a check how many runs and tickets failed and how they ended (fixed, waived, open), and per ticket-template section how many merged tickets answered none. Given a route or state and a selector, reports the text's width against the room it has at each viewport, locale and text scale, worst case first.

**`retro`.** Writes a rule record or an upstream issue draft from a captured signal; `retro demote` lists opinions that do not earn their place and drafts the demotion, filing nothing.

### Tickets and pull requests

| Command | What it does |
|---|---|
| `backlog` | Lists the workable tickets in order, the remaining count and the next pick. |
| `link-blockers` | Links the issues under an issue's "Blocked by" heading as native blocked-by. |
| `ticket` | Prints a ticket's title, labels and text from the configured tracker. |
| `decline` | Records that the engine's pick cannot be built and takes it out of the backlog. |
| `split` | Files one draft issue for each part the latest decline of a ticket named. |
| `slice` | Prints the spec slice of each requirement a ticket's `Satisfies:` line names. |
| `intent` | Classifies a planning request as product or creative. |
| `pr-body` | Checks a PR body keeps its closing line and the ticket's review sections. |
| `facts` | Reads the branch, the issue, its closing pull request and its CI result, and changes nothing. |
| `verify` | Runs a fresh-context verifier on a pull request head and records a verdict per criterion. |
| `verify-note` | Keeps one criterion's judgement during a running `verify`, for its verifier only. |
| `merge` | Squash-merges a pull request once every check passes and the verdict passes. |
| `handover` | After a failed verify, says the next move or hands the ticket to the owner. |
| `intake` | Answers a new issue with questions or a draft ticket. |
| `critique` | Runs a critic on a visual change and files its findings as tickets. |
| `approval` | Says who may do an action: alone, alone and report, the owner or never. |
| `replay` | Files stored owner requests as issues in a sample repository, or proves that each bad merge is refused. |

**`replay`.** `replay --refusals [--json]` builds each bad merge as data and asks the decision `merge` makes for its answer: a red gate, a failed acceptance criterion, a head that changed after its verdict, a verdict or a status that a worker wrote, a change to a guard file, and an owner-review ticket with no word from the owner. It needs no pull request and changes nothing in the repository. It exits 1 when one is accepted, when one is refused for another reason, or when the sound pull request it compares them with is refused.

**`backlog`.** `--json` also lists `held` tickets and anomalies.

**`ticket`.** Prints a ticket's title, labels and text as markdown through the configured tracker, for every kind; `--json` gives the same as data. A ticket that does not exist exits 1 with one line.

**`decline`.** Each `--part "<title>"` names a ticket it could be split into; the issue lists them under Suggested split.

**`intake`.** `intake --issue <n> [--json]` answers one GitHub issue with one comment. An unclear issue gets questions. A clear one gets a draft ticket and the way to start it. An issue that shows no fault or gap gets the reason.

```
bun plugins/forger/bin/work.ts intake --issue 12
```

- [The start decision](engine.md#who-may-start-work-from-an-issue) says whether the issue may start. To approve an issue, a trusted account writes a comment whose first line is `forger: start`.
- An issue that may start gets the ticket sections below the author's words, and the intake label. After an approval, forger takes the draft that it posted before, if the title and the body did not change.
- A session drafts the answer. It can read a checkout of the base branch and can do nothing else: no command, no write, no settings file. The engine posts the reply. The session gets the issue text as data.
- `intake.daily_replies` caps the replies to people who are not trusted. Past the cap, the issue waits for a later run. `limits.dailyBudget` holds the issue in the same way.
- A later run does nothing when nothing changed since forger answered, or when the issue already has the intake label.
- It needs a backlog in GitHub issues and the `claude` harness, which alone can start a session that only reads. The `triage` skill slot sets the method when it names a file.

**`split`.** `split <n>` files one draft issue for each part the latest decline of issue n named, with no intake label, and prints their numbers. A part already filed is not filed again; with no parts recorded it exits 1.

**`pr-body`.** It warns, without failing, when the first line is a heading or a placeholder, or a sentence is over its limit; `check ticket` warns the same way.

**`facts`.** Reads the branch, the issue, its closing PR and a PR's CI conclusion, changing nothing. `--guards <path>...` lists the guard files and the test files that name any of the paths. `--product` prints the parsed product brief (`docs/product.md`: who it is for, the journeys, how success shows, what is out, and the `problems` where a section is missing or empty), or `{"present": false}` when there is none. It reports the loop checkout's branch and whether it is clean, the base head on `origin`, and an issue's closing PR (or a PR alone): whether it merged and its CI conclusion, `success`, `failure`, `pending`, or `none` when the repo has no CI, read without touching the working tree. With the delivery pack, an issue also carries `delivery` for the PR that closed it: `delivered`, `failed`, `rolled_back` or `null`.

**`merge`.** Waits for every check, then squash-merges only a passing, verified PR, and closes the ticket when the base is not the default branch, which the code host would leave open. It accepts only a verdict the engine on this machine recorded. A worker running it (or `verify`) is refused.

**`critique`.** Runs a critic on a change the audience sees and files its findings as tickets. `critique --pr N [--threshold high, medium or low] [--force] [--json]` runs after a merged change whose diff shows a ui path or a capture; a change that is not visual, a plan with no verbatim brief and a PR with no capture are skipped with the reason. For each dimension the critic says whether the version before or after is closer to the brief, or neither. It is asked twice with the order swapped, and an answer that changes with the order counts as neither. A new screen is compared with the approved frame, found under `docs/design/` through the ticket the PR closes and the links of both. A dimension that got worse is a finding. A new screen with no approved frame is not compared. With nothing to compare, the critic lists the findings itself. Filing is the manager's alone-and-report action (`file_critique_tickets`), the record is kept beside the verdicts, and a critique sets no status. The skill is in [skill slots](skill-slots.md).

**`approval`.** It answers for the manager, or with `--as supervisor` for the supervisor.

**`verify`.** Runs a fresh-context verifier on a PR's head and records its verdict per criterion; "Gates green" is decided from the head's CI checks, not by the model.

**`verify-note`.** For the verifier of a running `verify` only: keeps one criterion's judgement and evidence for the head, so a second attempt judges only the rest.

### Checks

| Command | What it does |
|---|---|
| `check` | Runs every check the installed packs declare with waivers applied, or the one named; see [Checks](#checks). |
| `contract` | Checks the result a slot's skill wrote against the slot's output contract. |
| `eval` | Runs a slot's skill on the slot's cases and scores each result. |
| `run-logged` | Runs a command and appends its output to a log the verifier checks. |
| `hook` | The harness's tool-call hook: refuses a call that breaks the hook policy. |

**`run-logged`.** Runs a command (several arguments stay one argument each), passes its output through and appends it, with the folder it ran in, to a log the verifier checks; test result lines (bun, TAP, vitest and Playwright) are always kept and a cut output is marked `truncated`.

### Setup, packs and skills

| Command | What it does |
|---|---|
| `setup` | Installs the chosen packs into `.forger/` without overwriting. |
| `migrate` | Moves forger's files from the legacy layout to `.forger/`, or the state to the state branch. |
| `link` | Puts a `forger` link to the launcher on your path. |
| `install` | Installs forger on this machine, or brings it to one version. |
| `unlink` | `unlink [--dir DIR]` removes that link when it points at a forger launcher, and refuses otherwise. |
| `packs` | Lists the available packs and which are installed; `--detect` suggests packs. |
| `opinions` | Lists each installed opinion with its pack, rung and enforcing check. |
| `skills` | Resolves each skill slot to its skill or the built-in fallback. |
| `pipeline` | Resolves the pipeline for a ticket: each stage, its slots and the gate after it; `--mermaid` prints it as a flowchart (not with `--json`). |

**`setup`.** Installs the chosen packs into `.forger/` without overwriting, and records them in the lock file. Prints each model id of the config that is not in the form the harness takes, without changing the config. Lists each command file it wrote that git ignores or does not track, and each runtime file git still tracks, with the `git rm --cached` command that stops tracking it; it runs none itself. With `--tracker jira`, `--jira-site` and `--jira-project` are written to the config and no label is made.

**`link`.** `link [--dir DIR] [--json]` puts a link named `forger` to the launcher in `DIR` (default `~/.local/bin`). It makes that link only, never edits a shell profile, refuses to replace anything that is not a link to a forger launcher, says whether `DIR` is on `PATH` and prints the line to add when it is not. A second run changes nothing.

**`install`.** `install [--version V] [--repos] [--dir DIR] [--json]`, or `install --restart [--all] [--dry-run] [--version V] [--timeout S] [--json]` under running loops. `install --engine V [--json]` installs one release into `~/.forger/engines/V`, for the projects that [name it](install.md#one-engine-version-per-project), and touches nothing else. Without `--engine`, it installs forger on this machine, or brings it to one version when it is already there. It moves `~/.forger/engine` to the latest release tag (or `V`) and refuses while a loop's engine runs from it, links the launcher as `link` does, installs, enables or updates the harness's forger plugin with the harness's own plugin commands, says whether the engine-location variable is set and prints the line to set when it is not, lists the set-up repositories whose packs are behind, and lists each loop that runs another version with the command that restarts it. With `--repos` it upgrades the packs of each repository with no live engine, on a branch, landed by pull request. It ends with one table of each part, the version before, the version after and what is still to do. It edits no shell profile, no harness settings file and no repository file by hand, and a second run changes nothing. With `--restart` it pauses the loop of the project it runs in, stops its supervisor, installs, upgrades its packs, starts them again and clears only its own pauses, touching no other project (`--all`: every project on the machine), in a process that outlives the caller and can be resumed; see [install](install.md#update-under-a-running-loop).

### UI

| Command | What it does |
|---|---|
| `screenshot` | Starts the app and captures each route and named state. |
| `ui` | Approves the committed captures of a named state as its baseline (`ui approve`). |

**`screenshot`.** Starts the app and captures every route and named state at each viewport, theme and locale; `--before` also captures the base branch and writes a side-by-side image per changed screen; `--wireframe` captures a design frame and audits it for accessibility.

## Checks

`check` runs every check the installed packs declare, with waivers applied. Name one to run it alone: `arch`, `structure`, `ci`, `decisions`, `guards`, `docs`, `safety`, `delivery`, `journeys`, `budgets`, `tests`, `coverage`, `ui`, `a11y`, `spec`, `ticket`, `drafts`, `hooks`, `commands`, `models`, `tracker` or `sandbox`. `--json` reports per check, with the gaps and the stale waivers. Which opinion each check enforces is in [Opinion packs](../08-opinion-packs.md).

| Check | Fails on |
|---|---|
| arch | An import across a forbidden layer edge, a declared folder with no README or entry file, or a missing or malformed layer map. |
| structure | A new oversized folder, prefix cluster, folder-named file, file in a frozen folder, re-export-only file or broken import rule. |
| ci | A CI fault that its recorded baseline does not hold; with no baseline it only warns. |
| decisions | A new dependency or a layer-map change with no decision record in the same diff. |
| guards | A loosened or deleted guard, a deleted test file or an added skip that the ticket's Decisions do not name. |
| docs | A broken writing rule, an unknown command or flag, a wrong configuration table or a closed roadmap item. |
| safety | An added secret or env file, a stored-shape change with no test, a failing dependency audit or a sensitive path with no threat note. |
| delivery | An invalid `.forger/deliver.json`. |
| journeys | A journey that fails or takes too much longer than its record. |
| budgets | A number worse than its record, a command that fails or output that is not a number. |
| tests | A `fix:` commit with no test change, or a unit test that uses the network. |
| coverage | Coverage below the baseline or the floor, or no baseline. |
| ui | A UI change with no screenshot, a raw colour literal, a wrong design colour or contrast, or a screenshot that differs from its baseline. |
| a11y | A serious or critical accessibility result, a focus trap, an unreachable control or a focus that does not show. |
| spec | A named MUST requirement that is unsatisfied, a satisfied MUST that is lost or an issue that names no requirement. |
| ticket | An acceptance criterion that no command or named state can decide, or a footprint shared with an unordered open ticket. |
| drafts | A drafted ticket that the loop cannot file. |
| hooks | A missing or broken hook policy, a dropped default rule with no waiver or harness settings that do not run the hook. |
| commands | A command file that is missing, ignored by git or not tracked. |
| models | A configured model id that is not in the form the harness takes. |
| tracker | A Jira tracker whose variables, credential, project or statuses are not ready. |
| sandbox | A docker sandbox image that does not meet the image contract. |

### check arch and check decisions

`check arch` fails an import that crosses an edge the layer map of `.forger/architecture.json` forbids. A missing or malformed layer map is an error, never a pass. `check decisions` reads the working tree and branch against the merge-base with the configured base branch: a dependency added to a manifest, or any change to the layer map, needs a new or changed Markdown file under `docs/adr/` in the same diff, and files there that start with the same number are one finding that names both. A version bump or a removed dependency needs no ADR. A base branch that cannot be resolved is an error.

### check structure

Fails on a new folder over the size limit, a new prefix cluster, a file named after its folder, a new file in a frozen folder or a file that only re-exports. Findings recorded in `.forger/structure-baseline.json` warn; `--baseline` writes that record once and `--update` only removes entries that no longer hold.

### check ci

Reports runtime versions that disagree or use a floating tag, across version files, GitHub workflows, install scripts and Dockerfiles. It also reports a cache key that changes only with a lockfile and has no `restore-keys`. It reports a job that runs on a pull request and again on the merge push with no reuse of the result. It reports two jobs of one event that call the same test, lint or typecheck script. With no `.forger/ci-baseline.json` each finding warns. `--baseline` writes that record once; after that a new finding fails, and a record that grows on a branch fails too. `--update` only removes entries that no longer hold. `.forger/ci.json` names the `provider` and the `ignore` globs. A provider it cannot read is a gap, not a pass.

### check guards

Fails when the diff against the merge-base loosens a guard file (a minimum lowered, a maximum raised, or a number of unknown direction changed), deletes a guard or test file, or adds a skip or focus to a test, unless the ticket's Decisions name the file. Each finding says to ask the owner, who records it with `decide`.

### check docs

Runs the docs check alone, with `.forger/waivers.json` applied as the full `check` applies it: the writing rules always and, when the `docs` pack is installed, its content rules. It fails an engine command or flag a page names in backticks that the help text does not list, a key of the config type the configuration page's table lacks (or a row it has no key for), and a roadmap item whose issues are all closed. A decision record, a plan and a changelog are not read for commands.

### check safety

Reads the working tree and branch against the merge-base with the configured base branch; an unresolvable base is an error. A finding names the file, line and pattern and never prints the match. The audit needs the network, so it runs in `check` and unit tests use recorded output.

### check tests, coverage and budgets

`check tests` reads commits and the working tree against the merge-base. `check coverage` holds line and function coverage of the files inside the repository against the baseline and, when `.forger/testing.json` sets `coverage_floor`, fails each file below it (files under `coverage_exclude` are skipped and listed on stderr). `--uncovered PATH` prints the uncovered lines plus uncalled functions under PATH; `--files` lists each file below full coverage. `check coverage --update` creates the baseline or raises it, never lowers it, and a missing or empty coverage report is an error. `check budgets` runs each command in `.forger/budgets.json` and fails on a number worse than its record in `.forger/budgets-baseline.json`, on output that is not a number or on a failing command; a budget with no record is a gap. A budget with `members` is a set: `members` prints one member key per line and `command` one `key number` line per member; each member and their total are held, and a listed member with no number fails. `--update` records new and better numbers, refuses a worse one and drops a member that is no longer listed. `check budgets --json` prints `findings`, `gaps` and `budgets`, the numbers each budget measured.

### check delivery

Validates `.forger/deliver.json` (a `check` command, non-empty commands, positive timeouts) and runs none of the commands.

### check journeys

Starts the app when `.forger/journeys.json` names a `start`, waits for `ready`, runs each journey's command and stops the app, failing on a journey that exits non-zero or takes more than `time_tolerance` longer than its record in `.forger/journeys-baseline.json` each time it is measured. A journey over its time is measured again, at most twice, and passes when one measurement is within it. No journey named, or none recorded, is a gap, not a pass. `--json` adds each journey's seconds, with the earlier slow measurements under `slow`; `--update` records new and faster times and refuses a slower one unless `--slower` is given.

### check ui and check a11y

`check ui` reads the working tree and branch against the merge-base. When `ui.json` names a `direction` file, it also fails a colour there that differs from the token of the same name, and a declared text pair below WCAG AA contrast. `screenshot` starts the app from `.forger/ui.json`, captures every route x viewport x theme into `docs/screenshots/<route>-<viewport>-<theme>.png` and stops the app; a re-run overwrites the same files. When Playwright or the app is unavailable it exits 2, apart from a bad config (exit 1). An optional `captures` list declares scripted interactions, and `screenshot --capture <name>` records one into `docs/screenshots/<name>.webm`, with a GIF beside it when `ffmpeg` is installed. `check ui` counts an updated capture as evidence like a still. `screenshot --wireframe <ticket>` also runs the `check a11y` audit on the frame it captures: a blocking finding is printed and exits 1, the images still written; when the audit cannot run, such as without `axe-core`, it says that the frame was not audited. `ui approve <state>` copies a state's committed captures under `.forger/ui-baselines/` and records who approved them in `approved.json`; `check ui` then compares each with its baseline within the `tolerance` of `ui.json` (a per-channel `pixel` slack and an `area` share of pixels that may exceed it), and the verifier is sent only the changed images that have no baseline on the base branch. A named state may carry an `assert` object, evaluated at every viewport and theme; its `fits` selectors fail when text is cut off or spills out, or the page scrolls sideways, at 100% or 200% text. The whole `check` and `check a11y` serve the app the same way and audit each page with the project's own Playwright and `axe-core`; when the browser, the library or the app is unavailable the whole run reports a gap that does not fail, while `check a11y` by name exits 2. The axe run includes the WCAG 2.2 `target-size` rule. A serious or critical result axe could not decide is a warning under `ui.a11y-undecided`, which `check a11y` by name prints on stderr; a waiver of it for the route records the answer. The audit also opens each route with reduced motion set; an endless CSS or Web Animation is a warning under `ui.reduced-motion`. A canvas cannot be read this way.

### check spec

Joins the requirement IDs the branch's issue names, the head report and the base report. A missing provider or a missing base report is a gap, never a pass. `--json` also gives the requirement counts by state. The first provider runs the `slcr` binary and parses its output at the boundary; an output whose shape has changed is a gap that names the field. `slice <ID...>` prints the context for each requirement a ticket names.

### check drafts

`check drafts <file>` reads the drafted tickets under `## Drafted tickets` of a document and fails, naming the draft, when one lacks a part, names a phase that does not exist, is blocked by what is not a draft in the file or by a later phase or itself, or has a criterion `check ticket` would refuse. It also fails on a draft with the title of an open ticket named under `## Open from the last review`, which it asks the tracker about.

### check models, commands, tracker and sandbox

- `check models` fails on a model the config can pick (each tier of `model_by_priority` and the verifier's, resolved through `models`) that is not in the form the harness takes, naming the id, the config key and the listing command. It reads no catalogue, while `run` also reads the harness's catalogue and refuses to start on an id missing from it. A harness that says nothing about models is not checked.
- `check commands` fails on a command file the harness reads from the repository that is missing, ignored by git or not tracked, each with what to do. `run` refuses to start while it fails, and a harness that loads the plugin for the session has none.
- `check tracker` prints one line per question on a Jira tracker (variables set, credential accepted, project exists, each configured status exists) and one line for the other kinds.
- `check sandbox` starts the docker sandbox image as a real run does and tests it against the image contract, one line per item, and exits 0 only when all pass.

## What `measure` reports

`measure --json` reports, over all runs or the last N: runs and failures by cause, the share of runs that were off-pick or declined, how often the verifier blocked a PR and how often a PR it passed later failed, the terminal events, and the time, budget cap (`budget_cap_usd`), cost (`cost_usd`) and CI rounds per ticket (a `feat/issue-<n>` branch attaches to ticket `issue-<n>`). It also reports the merged tickets, the tickets that had to be redone and the events that stop the loop until a person acts, and the calls the worker's hook refused (`worker_denials`) by rule and by ticket.

**Cost.** The work log names each worker's session id, the harness's transcript for that session holds the token usage per message, and a price table kept as data turns it into dollars. A project overrides or extends the default prices in `.forger/prices.json`, keyed by model name (a key matches any model id that contains it), each entry giving `input`, `output`, `cache_read` and `cache_write` in dollars per million tokens. A ticket whose session has no transcript, or whose model has no price, reports `cost_usd` as null: unknown, never zero and never the cap. A session's transcript is found from the full id in the work log, or from its shortened form.

**Events.** [The events table](engine.md#events) lists every event. `events.jsonl` also records what the owner-intervention and pick-versus-built measures need: `picked` (with the ticket), `approval_asked` (the action and who may do it), `halt_cleared` (the halt's reason), `lease_takeover` (the previous holder), `contract_attempt` (the slot, the attempt and the problems), `owner_told` (the kind, ticket and text of each item the supervisor told the owner) and `deps_filed` (the tickets filed by `deps --file`). `events` and `await-event` skip them, so a watcher wakes only on a terminal event or a mid-run `worker_denied` (a call the worker's hook refused, with the rule and the command).

**Rework and escaped defects.** Per merged PR (ADR 0013), read from the tracker and git history. A PR is reworked when a later merge within a window of merges (`--window N`, default the five after it) deletes or replaces lines it added, or is a revert that names it. Context lines around a change, docs, lockfiles and the loop's own bookkeeping files do not count, and neither does a later PR that names the earlier one or its issue, which builds on it on purpose. An escaped defect is a `bug` issue that names a merged PR. A pick-versus-built mismatch is a `picked` event whose ticket differs from the issue the iteration's PR closed. When the tracker cannot be read the section reports unknown rather than zero.

**Opinions.** `measure --opinions` reads the records `check` leaves in a worker and reports, for each installed opinion that has a check, the runs that failed, the tickets that failed and how each ended: fixed (the ticket's last run was clean and it merged), waived (the opinion's last record is a waiver) or still open. Opinions that never failed come last, which is where a rule that costs more than it catches shows up. It also counts, per section of the ticket template, the merged tickets that answered "none". With no records yet it says so and exits 0.

**Comparison report.** `measure --report` folds the measures into the five-measure comparison report of ADR 0012, and `measure --diff A.json B.json` gives the per-measure delta between two saved reports. The report's cost per merged ticket is the session spend of every ticket in the period, merged or not, over the merged tickets; it is null when nothing merged or any ticket's cost is unknown, and `cost_unknown_tickets` counts those tickets. The budget cap is not part of it. A report saved before `worker_commands` existed has none, and `measure --diff` does not compare it.

**Comparison record.** A comparison of two replays is recorded in `.forger/comparisons.json`, a list, oldest first, of `{engine, baseline, at}`: the full commit of the engine the later replay ran on, the full commit the earlier one ran on, and the date. The manager adds an entry by PR after it has run `measure --diff`. `report` then lists the changes to the engine's `packs`, `templates` and `commands` folders merged since the `engine` of the last entry, and asks the owner for a replay; it says so when no comparison is recorded.

**What `report` shows the owner.** Cost per merged ticket (the mean over tickets whose cost is known, with how many are unknown), the rework rate, escaped defects and owner interventions, all from `measure`. `report --json` carries them under `measures`; an unreadable tracker reports them as null, not zero. Owner interventions are unknown, with the reason, when the events file has no record of any kind for a run in the period; the comparison report then carries a null total with the reason, and `measure --diff` gives no delta for it.

**Workers side by side.** With workers side by side (ADR 0011) `measure` reports, from the iteration logs and the scheduling decisions the parallel loop records, never from a worker's account: merges per hour of wall time, split by the parallelism setting in force, with overlapping workers counted once; the conflict rate (conflicted runs over merged-or-conflicted runs) and the pairs of tickets that overlapped a conflicted run, which is evidence the rule paired tickets it should not have; rework, meaning tickets re-run after a conflict; and the rule's verdict mix, by reason, so a rule that answers `serial` almost always is seen as one that buys nothing. Keep parallelism above 1 while merges per hour rise and the conflict rate stays low; otherwise set it back to 1 in the config.

## Dependency upkeep

`deps` reads the npm registry through `npm view`.

- `deps --plan` lists, for each direct dependency of the root and workspace packages, the newest stable version published for at least `deps.cooldown_days`: `bumps` (patch and minor), `majors`, `held` (with the day the cooldown ends) and what is not measured. It changes and files nothing.
- `deps --file` turns that plan into queued tickets labelled `dependencies`: one for all patch and minor bumps (its acceptance includes the safety pack's `audit_command` when set) and one for each major (with a link to its release notes), at most `deps.max_tickets` for each run, the combined ticket first, then the majors furthest behind. The rest print as waiting. While an open ticket holds the combined bumps, or a major of the same dependency, none is filed for it and the ticket is named. It records a `deps_filed` event, changes no file in the repository and opens no pull request.
- With `deps.advisory_command` set, a release that fixes an advisory affecting a direct dependency is the target even inside the cooldown (the lowest such release when no ripe one has the fix), and the plan entry and the ticket name the advisory.
- Each filed ticket names, under `Supersedes`, the open pull requests of `deps.bot_logins` accounts that bump one of its dependencies to its target or below.
- `deps --close-superseded` closes each such pull request whose bump the base branch already has, with a comment that points to the pull request (or commit) that made it, and prints what it closed. The base branch is read from the ranges its `package.json` files declare, so a bump made only in a lockfile closes nothing. A bot pull request is read only when its title names one bump and it changes nothing but manifests and lockfiles: grouped bumps and other ecosystems are left alone. A pull request that may cross a major stays open while a major ticket of that dependency is open, and the bot is never told to ignore a version.
