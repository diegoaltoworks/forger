# Using forger directly

Forger's point is that a model session drives and answers to a deterministic process, so most people never type an engine command: they say what they want and the session runs the commands. This page is for the person who wants to look at a loop, answer it and check a repository without a session. It documents the commands; it does not recommend running the loop by hand.

## Vocabulary

| Term | What it is | Who runs it |
|---|---|---|
| Slash command | A command typed in a harness session, such as `/forger:work`. | The owner, or the manager session for the owner. |
| Engine command | One of the engine's own commands, such as `status`, with its flags. | The owner in a terminal, the manager, a worker, the supervisor or the engine. |
| Launcher | The `forger` file in the plugin's `bin` folder. `forger <command>` runs the engine command. | The owner in a terminal. |
| Long path | `bun <plugin>/bin/work.ts <command>`, which the launcher runs. Every command file and skill keeps it, because a worker must run the engine that started it. | A session, a worker or the engine. |

The roles are the [glossary](../GLOSSARY.md)'s: the owner decides, the manager works with the owner, the engine picks and runs, a worker builds one ticket, the supervisor follows loops with no AI in it.

## Link the launcher

The install skill puts `forger` on your path. To do it by hand, run `link` once through the long path:

```
bun <plugin>/bin/work.ts link
```

`link` puts a link named `forger` in `~/.local/bin`, or in the folder `--dir` names. It makes that link only and edits no shell profile. It says whether the folder is on `PATH` and prints the line to add when it is not. It refuses to replace a file that is not a link to a forger launcher, and a second run changes nothing. `unlink` removes the link when it points at a forger launcher.

When `FORGER_PLUGIN_ROOT` is set, the launcher runs the engine under that root, so a worker that types `forger` runs the engine that started it. Run every command from the repository root, so the engine finds `.forger/`.

## See the loop

| Command | What it does | Changes anything |
|---|---|---|
| `status` | The engine's liveness, any halt, the counters, the current ticket and the next pick. | No |
| `watch` | Live status, or the events of several loops. | No |
| `events` | The events so far. | No |
| `await-event` | Blocks until an event past a given count arrives. | No |
| `orient` | What the manager should do on arrival. | No |
| `report` | Across loops: merged, in progress, next, waiting on the owner. | Notes the report it printed |
| `desk` | Everything that waits for the owner, with the command that records each answer. | No |
| `pipeline` | The stages, slots and gates a ticket runs through. | No |
| `skills` | Which skill fills each slot. | No |
| `measure` | Runs, failures, time, cost and rework. | No |
| `retro` | A rule record or an upstream draft from a captured signal. | Writes the record or draft |
| `backlog` | The workable tickets in order and the next pick. | No |
| `ticket` | One ticket's text. | No |
| `facts` | The branch, the issue, its pull request and its checks. | No |
| `packs` | The available packs and which are installed. | No |
| `opinions` | Each installed opinion with its enforcing check. | No |
| `catalogue` | The failure catalogue's rows; `--update` syncs them with the tracker. | With `--update` |
| `deps` | The dependency plan; `--file` files its tickets. | With `--file` or `--close-superseded` |
| `release` | The next version's plan; writes the version and changelog entry. | Yes |
| `replay` | Files stored owner requests in a sample repository. | Yes |

## Answer the loop

| Command | What it does | Changes anything |
|---|---|---|
| `approve` | Records approval of a ticket the owner reviews. | Yes |
| `send-back` | Returns an owner-review pull request to the loop with the reason. | Yes |
| `decide` | Records the owner's answer on a ticket. | Yes |
| `resume` | Clears a halt, recording the cause. | Yes |
| `halt` | Halts the loop by hand. | Yes |
| `reset` | Resets the state to start fresh. | Yes |
| `recover` | Recovers the standing halt when its recovery is known. | Yes |

## Run the loop

| Command | What it does | Changes anything |
|---|---|---|
| `run` | Runs the loop for N iterations, or until the backlog is done. | Yes |
| `supervise` | The supervisor; `--unit` prints the service definition and installs nothing. | Yes, except `--unit` |

## Check a repository

| Command | What it does | Changes anything |
|---|---|---|
| `check` | Runs the checks of the installed packs; name one to run it alone (`structure`, `docs`, `guards`, `journeys` and the rest). | Only with `--update` or `--baseline` |
| `contract` | Checks a skill's result against its output contract. | No |
| `eval` | Runs a slot's skill on its cases and scores them. | Writes scores |
| `screenshot` | Captures every route and state of the app. | Writes captures |
| `ui` | Approves committed captures as the baseline. | Yes |
| `slice` | The spec slice a ticket satisfies. | No |
| `intent` | Classifies a planning request. | No |
| `pr-body` | Checks a pull request body keeps its closing line. | No |

## Set up and upgrade

| Command | What it does | Changes anything |
|---|---|---|
| `setup` | Installs the chosen packs into `.forger/`, never overwriting; `--upgrade` brings them to this plugin's version. | Yes |
| `migrate` | Moves forger's files from the legacy layout, or the state to the state branch. | Yes |
| `link` | Puts the `forger` launcher on your path. | One link |
| `unlink` | Removes that link. | One link |

## Commands a worker or the engine calls

A person should not run these. Each acts on one ticket's pull request or the loop's own record, and the engine or worker that calls it holds the facts it relies on.

| Command | Why a person should not |
|---|---|
| `verify` | Runs the fresh-context verifier and records its verdict on a pull request's head. |
| `verify-note` | For the verifier of a running `verify` only. |
| `merge` | Merges a verified pull request; a worker running it is refused when it is not the engine that started it. |
| `decline` | Takes the engine's pick out of the backlog; the worker that cannot build it records why. |
| `split` | Files the parts a decline named. |
| `handover` | After a failed verify, says the next move. |
| `critique` | Files the critic's findings as tickets. |
| `approval` | Answers who may do an action, for the manager or the supervisor. |
| `worktree` | Creates a ticket's worktree and branch. |
| `rebase` | Rebases a ticket's branch on the base branch. |
| `run-logged` | Runs a command and appends its output to the log the verifier checks. |
| `hook` | The harness's tool-call hook. |
| `link-blockers` | Links an issue's blockers as native blocked-by. |

The [commands reference](reference/commands.md) covers the commands; `<command> --help` lists the flags of one.
