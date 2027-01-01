# Using forger directly

Forger's point is that a model session drives and answers to a deterministic process, so most people never type an engine command: they say what they want and the session runs the commands. This page is for the person who wants to look at a loop, answer it and check a repository without a session. It documents the commands; it does not recommend running the loop by hand.

## Vocabulary

| Term | What it is | Who runs it |
|---|---|---|
| Slash command | A command typed in a harness session, such as `/forger:work`. | The owner, or the manager session for the owner. |
| Engine command | One of the engine's own commands, such as `status`, with its flags. | The owner in a terminal, the manager, a worker, the supervisor or the engine. |
| Launcher | The `forger` file in the plugin's `bin` folder. `forger <command>` runs the engine command. | The owner in a terminal. |
| Long path | `bun <plugin>/bin/work.ts <command>`, which the launcher runs. Every command file and skill keeps it, because a worker must run the engine that started it. | A session, a worker or the engine. |

The roles are the [glossary](../../GLOSSARY.md)'s: the owner decides, the manager works with the owner, the engine picks and runs, a worker builds one ticket, the supervisor follows loops with no AI in it.

## Link the launcher

The install skill puts `forger` on your path. To do it by hand, run `link` once through the long path:

```
bun <plugin>/bin/work.ts link
```

`install` installs forger on the machine or brings every part of it to one version: the engine clone, the launcher link, the harness's plugin, and a list of set-up repositories and loops on another version. It is the command to run to update.

`link` puts a link named `forger` in `~/.local/bin`, or in the folder `--dir` names. It makes that link only and edits no shell profile. It says whether the folder is on `PATH` and prints the line to add when it is not. It refuses to replace a file that is not a link to a forger launcher, and a second run changes nothing. `unlink` removes the link when it points at a forger launcher.

When `FORGER_PLUGIN_ROOT` is set, the launcher runs the engine under that root, so a worker that types `forger` runs the engine that started it. Run every command from the repository root, so the engine finds `.forger/`. `FORGER_DEBUG=1` shows the stack of an unexpected error.

## Which commands change anything

[The commands reference](commands.md) lists every engine command with what it does. This page adds which of them change something.

**Look at a loop with no session.** These read and change nothing: `status`, `watch`, `events`, `await-event`, `desk`, `pipeline`, `skills`, `backlog`, `ticket`, `facts`, `packs`, `opinions`, `measure`, `slice` and `intent`. `version` prints which engine this is and where it runs from. `status` shows liveness, which engine and packs, any halt, the counters, the current ticket and the next pick; `watch` follows several loops. `report` changes only the marker of the report it printed, and `retro` writes the record or draft it is asked for.

**Read, and sometimes write.** `orient` settles the runs and the lock a dead engine left behind. `contract` checks a result and, with `--ticket`, records the attempt as an event. `pr-body` checks a body and, with `--fix`, adds a missing closing line to the file.

**Answer the loop.** `approve`, `send-back`, `decide`, `resume`, `halt`, `reset` and `recover` record an answer or change the halt, so each changes the loop's state.

**Run the loop.** `run` and `supervise` start work. `supervise --install` writes and enables the service that restarts the supervisor after a reboot, `--uninstall` removes it, and `supervise --unit` prints the definition and installs nothing.

**Check a repository.** `check` changes nothing except with `--update` or `--baseline`. `eval`, `screenshot` and `ui` write scores, captures or the baseline.

**Set up and upgrade.** `setup`, `migrate`, `install`, `link` and `unlink` change files. `install` writes in the home folder and through the harness's plugin commands, and in a repository only with `--repos`, by pull request. `link` and `unlink` change one link only.

**Change the tracker or the repository.** `release` and `replay` do. `catalogue` and `deps` only read, except with `--update`, `--file` or `--close-superseded`.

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
| `intake` | Posts a comment on an issue, and may put it in the backlog. CI or the loop calls it. |
| `approval` | Answers who may do an action, for the manager or the supervisor. |
| `worktree` | Creates a ticket's worktree and branch. |
| `gc` | Removes the worktrees, branches and verify checkouts that merged tickets and dead verifies left, and the plugin-record entries of folders that are gone. |
| `rebase` | Rebases a ticket's branch on the base branch. |
| `run-logged` | Runs a command and appends its output to the log the verifier checks. |
| `hook` | The harness's tool-call hook. |
| `link-blockers` | Links an issue's blockers as native blocked-by. |

The [commands reference](commands.md) covers the commands; `<command> --help` lists the flags of one.
