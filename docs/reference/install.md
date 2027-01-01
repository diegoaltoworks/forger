# Install

Install, update and onboard in detail. The short path is in
[`../getting-started.md`](../getting-started.md).

## The three steps

<p align="center">
  <a href="../../assets/diagrams/forger-install-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../assets/diagrams/forger-install-dark.svg">
      <img alt="The three install steps: add the skills in a terminal, install forger once in a session, set up each project in a session" src="../../assets/diagrams/forger-install-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="../../assets/diagrams/forger-install-light.svg">light</a>, <a href="../../assets/diagrams/forger-install-dark.svg">dark</a></p>

1. Add the skills, in a terminal, once. It leaves the forger skills in your harness.

   ```
   npx skills add diegoaltoworks/forger
   ```

2. Install forger, in a session, once on the machine. It writes the engine into a folder in your home and nothing into a repository. It also puts `forger` on your path.

   ```
   /forger-install
   ```

   <details>
   <summary>Command by harness</summary>

   | Harness | Command |
   |---|---|
   | Claude Code, Copilot, OpenCode | `/forger-install` |
   | Codex | `$forger-install` |

   </details>

3. Set up each project, in a session in that project. It prints what `setup` wrote.

   Switch to a branch first (`git switch -c forger-setup`): setup refuses on the base branch. Then run setup, review what it wrote, commit it, open a pull request and merge the pull request. Workers build from the remote base branch.

   If setup prints a `coverage` line or the tracker is `local`, do [the two extra steps](../getting-started.md) before you commit.

   ```
   /forger-setup
   ```

   <details>
   <summary>Command by harness</summary>

   | Harness | Command |
   |---|---|
   | Claude Code, Copilot, OpenCode | `/forger-setup` |
   | Codex | `$forger-setup` |

   </details>

Before it links or installs anything, step two compares the commit it fetched with the commit of the release tag as the host reports it (`git ls-remote`). When the tag is not found or the commits differ, it stops and says so. Release tags are protected as described in [`release.md`](release.md).

In Claude Code, step two also installs the forger plugin with its own plugin commands. Restart Claude Code after it. The plan and work commands come from the plugin, and setup writes no copy into the repository.

The skills tool reports installs by default; set `DISABLE_TELEMETRY=1` to turn that off.

## Prerequisites

- [Bun](https://bun.sh) on `PATH` (the engine is a Bun program). The engine loads only its own files and the runtime's built-in modules, so nothing is fetched or installed, and it starts offline.
- One supported harness CLI on `PATH`: `claude`, `opencode`, `codex` or `copilot` (the engine spawns it per iteration).
- The `gh` CLI, authenticated, when `tracker.kind` is `github`.

## Install and update

Install and update are the same command, `forger install`, and the install skill is one call to it. On an empty machine it needs the engine once, so the skill fetches the engine at its release tag and then runs the command; later, `forger install` alone is the update. It is safe to run again: a second run changes nothing.

```
forger install [--version V] [--repos]
forger install --restart [--all] [--dry-run] [--version V] [--timeout S]
```

With a loop running, use `forger install --restart` in its project, or `/forger:update`, which shows the dry run, asks once and then runs it. See [Update under a running loop](#update-under-a-running-loop).

It brings every part to one version, in order, and ends with one table of each part, the version before, the version after and what is still to do:

1. The engine clone, `~/.forger/engine`, moves to the latest release tag (or `V`). It refuses while a loop's engine runs from that folder, names the loop, and says to run `forger halt --wait` there first.
2. The launcher link, as `forger link` makes it.
3. The harness's forger plugin, with the harness's own plugin commands: installed when missing, enabled when disabled, updated when older. It edits none of the harness's files.
4. The engine-location variable: it says whether the variable is set for the harness's sessions and to what, and prints the line to set when it is not. It edits no profile and no settings file.
5. Each repository set up on this machine (setup records its folder in `~/.forger/projects.json`): it says whether the packs are behind. With `--repos` it also upgrades each one that has no live engine, on a branch, landed by pull request, as `/forger:update` does.
6. Each loop whose supervisor or engine runs another version, with the command that restarts it on the new one.

### Update under a running loop

Run `forger install --restart` inside a project. It brings that project to one version and leaves its loop running. It reads no other project's tracker and writes to no other repository.

1. It reads the target version. When everything this project uses is at it already, it says so and changes nothing.
2. It lists the other projects on the machine by folder and version, from local files only. Each updates itself.
3. It pauses this project's loop, so that its ticket in progress ends first, and then stops its supervisor.
4. It does what `forger install` does, and upgrades the packs of this project. The launcher and the harness's plugin are shared by the machine.
5. It clears only the pauses it made. A halt that stood before stays.
6. It starts the supervisor again, an installed service through its service manager, or the engine of a loop that had no supervisor.

It stops before it changes anything in two cases:

- The engine folder must move and another project's loop or supervisor runs from it.
- The supervisor of this project also runs another project.

To update one project then, [name its engine version](#one-engine-version-per-project). A project that names a version is moved by changing that name, and `--restart` does not move it.

An owner who runs every project on the machine uses `forger install --restart --all`. It does the steps above for every project: it pauses every loop on the shared folder and does what `forger install --repos` does. It names and skips a project that it cannot read, and goes on with the others. When the loop of such a project runs from the shared folder, it stops, because it cannot pause that loop. An agent never runs `--all`.

The steps run in a process of their own. The command prints its pid and its log, and follows the log. If the session ends, the update goes on. Run the same command again to follow it, or to finish an update whose process died. The record is in the project's temporary folder, or in `~/.forger` with `--all`. If a pause times out (`--timeout`) or the engine cannot move, it starts again what it stopped, names the failed step and exits 1. `--dry-run` prints the steps and names an unfinished update, and changes nothing.

The plugin steps run only where the harness has plugin commands (Claude Code). To do the plugin step by hand, run the install commands in the block for your harness below.

To put `forger` on your path alone, run `forger link`, or `bun <plugin>/bin/work.ts link` where `<plugin>` is the plugin folder.

For another harness, and for how to update, open the block for yours.

<details>
<summary><b>Claude Code</b></summary>

Install:

```
claude plugin marketplace add diegoaltoworks/forger
claude plugin install forger@forger
```

Update on each machine with `forger install`, then restart Claude Code. By hand, the plugin step is:

```
claude plugin marketplace update forger
claude plugin update forger@forger
```

Or run `/forger:update` in a repository that is set up. It updates that project under its running loop and upgrades its packs by pull request.

Commands are named `/forger:<step>`, for example `/forger:work`.

The `forger-install` skill installs the plugin for you with the commands above when the plugin list lacks it, and leaves an installed plugin as it is. After the three install steps, restart Claude Code and type `/forger:plan`, then `/forger:work`. The plugin carries the commands. In the repository, `setup` installs the loop's files under `.forger/` and the guard as a hook in `.claude/settings.json`.

</details>

<details>
<summary><b>Codex</b></summary>

Whether a real run has used this adapter is in the [adapters reference](adapters.md#guards).

Commands:

| Step | Command |
|---|---|
| setup | `$forger-setup` |
| plan | `$forger-plan` |
| work | `$forger-work` |

Codex needs no plugin. Run the install steps in order: the skills command in a terminal, the install skill once in a session, then the setup skill in a session in each project.

```
npx skills add diegoaltoworks/forger
$forger-install
$forger-setup
```

The install skill fetches the engine and writes nothing into a repository. The setup skill runs setup itself, so the setup line below is only for running setup again by hand, from the repository you want the loop to work on.

```
bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness codex
```

To update, run the install skill again: install and update are the same command, `forger install`. With the loop's engine ended, it moves `~/.forger/engine` to the latest release and says what is left to do. Then run the setup line above again and `forger-update` in each repository that is set up.

Commands are named `forger-<step>`, for example `$forger-work`.

`setup` writes the packaged commands to `.agents/skills/`, where the harness
reads them (see [Adapters](adapters.md)), installs the guard as a hook file and
records the harness in the config. Trust the project and review the hook with
`/hooks`.

</details>

<details>
<summary><b>Copilot</b></summary>

Whether a real run has used this adapter is in the [adapters reference](adapters.md#guards).

Commands:

| Step | Command |
|---|---|
| setup | `/forger-setup` |
| plan | `/forger-plan` |
| work | `/forger-work` |

Copilot needs no plugin. Run the install steps in order: the skills command in a terminal, the install skill once in a session, then the setup skill in a session in each project.

```
npx skills add diegoaltoworks/forger
/forger-install
/forger-setup
```

The install skill fetches the engine and writes nothing into a repository. The setup skill runs setup itself, so the setup line below is only for running setup again by hand, from the repository you want the loop to work on.

```
bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness copilot
```

To update, run the install skill again: install and update are the same command, `forger install`. With the loop's engine ended, it moves `~/.forger/engine` to the latest release and says what is left to do. Then run the setup line above again and `forger-update` in each repository that is set up.

Commands are named `forger-<step>`, for example `/forger-work`.

`setup` writes the packaged commands to `.github/skills/`, where the harness
reads them (see [Adapters](adapters.md)), installs the guard as a hook file and
records the harness in the config.

</details>

<details>
<summary><b>OpenCode</b></summary>

Whether a real run has used this adapter is in the [adapters reference](adapters.md#guards).

Commands:

| Step | Command |
|---|---|
| setup | `/forger-setup` |
| plan | `/forger-plan` |
| work | `/forger-work` |

OpenCode needs no plugin. Run the install steps in order: the skills command in a terminal, the install skill once in a session, then the setup skill in a session in each project.

```
npx skills add diegoaltoworks/forger
/forger-install
/forger-setup
```

The install skill fetches the engine and writes nothing into a repository. The setup skill runs setup itself, so the setup line below is only for running setup again by hand, from the repository you want the loop to work on.

```
bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness opencode
```

To update, run the install skill again: install and update are the same command, `forger install`. With the loop's engine ended, it moves `~/.forger/engine` to the latest release and says what is left to do. Then run the setup line above again and `forger-update` in each repository that is set up.

Commands are named `forger-<step>`, for example `/forger-work`.

`setup` writes the packaged commands to `.opencode/commands/`, where the
harness reads them (see [Adapters](adapters.md)), installs the guard as a
plugin and records the harness in the config.

</details>

<details>
<summary><b>When does an installed copy change?</b></summary>

An installed copy changes only when it is updated, which is what a loop that does
real work needs: an engine loads its code from disk at each hook call, `verify`
and `merge`, so a copy that moves under a running loop leaves it part old code and
part new.

The plugin carries a version, and an update moves an installed copy from one version to the next; [releases](release.md) says how the next one is decided.

</details>

<details>
<summary><b>Can I install from a local checkout?</b></summary>

A local checkout is the source for a person developing forger. Add its path in
place of `diegoaltoworks/forger`. A repository whose loop does real work installs
from GitHub instead. Update the installed copy only when no engine that runs from
it is alive.

</details>

<details>
<summary><b>How do the command files find forger? (OpenCode, Codex, Copilot)</b></summary>

The command files hold no path of this machine. A worker the engine starts gets
the plugin's folder from the engine. In your own session set `FORGER_ROOT` to
the clone's `plugins/forger` folder (`setup` prints it). `setup --upgrade`
rewrites a file that holds a path.

</details>

<details>
<summary><b>Which command files does a worktree need? (OpenCode, Codex, Copilot)</b></summary>

A worker runs in a worktree made from the base branch, so these command files
must be committed and not ignored by git. `setup` lists the ones git ignores or
does not track, `check commands` fails on them, and `run` starts no worker until
they are on the base branch.

</details>

<details>
<summary><b>What if my harness's model ids carry a provider?</b></summary>

For a harness whose model ids carry a provider (see the
[adapters reference](adapters.md)), `setup` keeps the config's models and prints
each id that is not in that form. Map the roles under `models` to ids from the
harness's own listing, which `setup` never chooses for you. `check models`
confirms them.

</details>

<details>
<summary><b>What happens to a repository on the legacy layout?</b></summary>

Already-onboarded repos keep working with their files in `.claude/` (the legacy
layout): every command prints one warning naming `migrate`, which moves them to
`.forger/`. `migrate` also rewrites the moved paths in the moved Markdown and in
the root `AGENTS.md`, `CLAUDE.md` and `README.md`. It lists other tracked lines
that still name an old path, and ends with the command to run next. An old config without a `tracker` section gets the GitHub default on
merge. Set `tracker.kind` to `local` or `none` in repos that should stay off
GitHub Issues. A repo that opts in gets the loop labels from `setup`.

</details>

## One engine version per project

Projects on one machine can run different versions of forger. A project names its version in `.forger/engine-version`, a file it commits that holds one release tag:

```
v1.2.3
```

Install that version once on each machine that runs the project:

```
forger install --engine v1.2.3
```

- Each installed version has its own folder, `~/.forger/engines/<tag>`. Forger never changes it after the install, and installing one version leaves the others as they are.
- The hook line, the command files, the `forger` launcher and the supervisor start as before. The engine they start hands the command to the version the project names.
- A project with no `.forger/engine-version` uses the shared engine, `~/.forger/engine`.
- If the named version is not installed, every command stops and prints the command that installs it. Forger does not fall back to another version. `install`, `link` and `unlink` still run.
- A worker keeps the engine that started it, and `verify` refuses another.
- What `run`, `verify` and `merge` start keeps their engine. A pull request that changes the version cannot choose the engine that judges it.
- `status` and `orient` say which version runs and which version the project names.
- `forger install` and `forger install --restart` do not upgrade the packs of a project that names a version. To move such a project, change the tag, install it, and run `/forger:update` there.

The shared engine hands over, so it must be a version that reads the file. An older shared engine ignores it. A named version that is older than this feature runs the project's own commands, but a supervisor it runs does not switch versions for other projects.

## Onboard a repo

Run `/forger:setup` (`forger-setup` in the other harnesses). Then fill in
`.forger/process.md` - the project's rules and **gotchas**. The worker treats
these as enforced. Run `/forger:plan` to generate the first tickets, and
`/forger:work` to start.

<details>
<summary><b>What does the setup step do?</b></summary>

It copies the templates into `.forger/` (never overwriting), asks for the gates
command and base branch, decides the tracker, creates the `ready-for-agent`
label, and gitignores the per-run state.

When it writes the config it records the base branch it finds: `--base-branch`
wins, then the default branch of the remote (`origin/HEAD`), then the current
branch, then the template's. Only the local repository is read, the output says
which of the four it used, and a config that exists keeps its base branch.

</details>

<details>
<summary><b>Which command and options does setup run?</b></summary>

The copy is a tested command:

```
bun "$CLAUDE_PLUGIN_ROOT/bin/work.ts" setup --json [--gates CMD] [--base-branch B] [--tracker KIND] [--jira-site URL --jira-project KEY] [--flavour NAME] [--packs A,B] [--harness H] [--sandbox S] [--credential KIND] [--starter NAME | --no-starter]
```

In a repository with no source file it first copies the starter from
`plugins/forger/starters/` (Bun and TypeScript by default), without
overwriting, and uses the starter's gates and packs.

`setup` run on the base branch refuses and writes nothing; run it on another branch (a repository with no commit yet can be set up on its first branch). It leaves branch protection alone and prints the one command that would change it: `--protect` makes the base branch require the `forger/verify` check when the token can, and reports it as a change made, or as one it could not make and why.

`--sandbox` sets where workers run, `host` or `docker`; `docker` also checks that the Docker API is reachable. `--credential` sets whether the harness's model credential is an `api_key` or a subscription token, and says how to make a subscription token for headless use.

</details>

<details>
<summary><b>What does setup write?</b></summary>

- It installs the chosen opinion packs (default `base` and `structure`) and records them in `.forger/forger.lock.json`. The structure pack's baseline is recorded when it is installed, and `setup --upgrade` adds the default packs an install lacks.
- It writes `.forger/` files only where they are absent.
- It installs the default `process.md`, the ticket, PR, work order, report, retro and rule templates and the hook policy (`.forger/hooks.json`).
- It adds the docs check to the gates and gitignores the per-run state.
- It installs the harness's guard (a hook or plugin, in the mechanism that harness documents, see [Adapters](adapters.md)). The guard refuses a worker's hand merge, base-branch or forced push, status write and state edit.

On a GitHub tracker it also creates the loop labels.

While a live engine run or supervisor holds the repository, `setup` and `setup --upgrade` refuse: they exit 1, write nothing and name the pid. Run `halt --wait` first. A lock whose pid is dead does not block. `setup --force` writes anyway and says what it overrode, for a lock you know is stale but cannot clear.

</details>

<details>
<summary><b>What is a `.upstream` file?</b></summary>

When `setup --upgrade` finds a file you refined and the pack changed too, it keeps your file and writes the pack's version beside it as `<file>.upstream`. Merge the two by hand, then run `setup --resolved <file>`: it records the pack's version in the lock and deletes the `.upstream` file, so the next upgrade keeps your merged file.

</details>

<details>
<summary><b>What if the hook line is old or my own?</b></summary>

The hook line refuses a worker's call when the hook cannot run. `setup --upgrade`
replaces the earlier hook lines (the bare `work.ts hook` command, and the fail-closed line that names the bare `$FORGER_PLUGIN_ROOT` with no fallback) with it and
reports the settings file as written. A project's own hook line is kept, and
`check hooks` fails on it until it fails closed or a waiver covers it. Commit the
changed settings file to the base branch: until then `check hooks` fails and
`run` starts no worker.

</details>

<details>
<summary><b>How do I use a Jira tracker?</b></summary>

Run `setup --tracker jira --jira-site URL --jira-project KEY`. It writes
`tracker.kind` and `tracker.jira` into the config, creates no label and makes the
status issue when `JIRA_EMAIL` and `JIRA_API_TOKEN` are set. Without them it
still writes the config, says which variable is missing and that the checks have
not run, and exits 0; `check tracker` reports the rest once they are set.

A repository that is set up changes its tracker kind by editing `tracker` in
`.forger/workloop.config.json` (a kept config is never rewritten by `setup`).
`/forger:update` carries the change through, since it keeps the config as it is.
See [the tracker](tracker.md).

</details>

## Start an unattended engine

`/forger:work` starts it for you. By hand, from the onboarded repository:

```sh
bun "$FORGER_ROOT/bin/work.ts" run --continuous --detach
```

<details>
<summary><b>Why not a background job?</b></summary>

A background job of a shell or agent session is not enough: it is signalled when
the session ends, and the loop stands idle. `--detach` starts an engine that no
session owns, in a systemd scope of its own on Linux where the host allows one.
The command says which way it started; [managing the loop](../04-managing-the-loop.md#who-starts-it)
has the rule.

</details>

<details>
<summary><b>Keeping loops running on a host</b></summary>

The [supervisor](../04-managing-the-loop.md#the-supervisor) starts and restarts the
engines of the repositories you name. This writes and enables the service that
keeps it alive after a reboot:

```sh
bun "$FORGER_ROOT/bin/work.ts" supervise --install --repos /path/to/repo,/path/to/other
```

`supervise --unit` prints the definition and writes nothing; `--uninstall`
removes what `--install` wrote.

</details>
