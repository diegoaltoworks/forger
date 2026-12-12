# Getting started

This page takes you from nothing to a running loop, one command per step. Each
step says what the command prints, so you know it worked. The detail behind each
step is in [Install reference](reference/install.md).

## 📋 1. Check the prerequisites

You need [Bun](https://bun.sh), one supported harness and, for a GitHub
tracker, an authenticated `gh`. The harness is Claude Code (`claude`),
OpenCode (`opencode`), Codex (`codex`) or Copilot (`copilot`). Only Claude Code
is proven by a real run; the other three are not yet proven (see
[Adapters](reference/adapters.md)).

```
bun --version
gh auth status
```

Each prints a version or `Logged in`. A `command not found` names the tool to
install first. Then check the harness you chose:

```
claude --version    # Claude Code
opencode --version    # OpenCode
codex --version    # Codex
copilot --version    # Copilot
```

## 📦 2. Install forger

In every harness, run this once, anywhere:

```
npx skills add diegoaltoworks/forger
```

Then ask the session to run the `forger` skill. It writes the engine into a
folder in your home, makes one link to it, and runs `setup` in the repository,
printing every file it wrote. The skills tool reports installs by default; set
`DISABLE_TELEMETRY=1` to turn that off.

Open the block for the harness you use. Forger decides the same things in each;
only the way you start a step differs. Claude Code can also install forger as a
plugin, an equal route for that harness.

<details>
<summary><b>Claude Code</b></summary>

The skills command above works here too. As a plugin, add the forger repository as a marketplace once, then install it. To
install from a local checkout instead, see the
[Install reference](reference/install.md#install-and-update).

```
claude plugin marketplace add diegoaltoworks/forger
claude plugin install forger@forger
```

The second command confirms the install. Restart the harness, then type
`/forger` in a session: the forger commands appear in the list. To update
later, see [Install reference](reference/install.md#install-and-update).

</details>

<details>
<summary><b>OpenCode</b></summary>

Not yet proven by a real run, and there is no forger plugin. The skill above
fetches the engine; the engine needs no install step. Ask the session to run the `forger` skill: it fetches the
engine and runs setup itself. The line below is only for running setup again by hand,
in the repository you want the loop to work on:

```
bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness opencode
```

It writes the forger commands to `.opencode/commands/`, where OpenCode reads them. It
also installs the guard that refuses a worker's hand merge and push to the base
branch, as a plugin.

It prints every file as `written` or `kept` and records the harness in
`.forger/workloop.config.json`, so the engine starts its workers with it. To
update later, see the update steps in [Install](reference/install.md); running the
`forger` skill again updates nothing, as it keeps the engine folder at its pinned tag.

</details>

<details>
<summary><b>Codex</b></summary>

Not yet proven by a real run, and there is no forger plugin. The skill above
fetches the engine; the engine needs no install step. Ask the session to run the `forger` skill: it fetches the
engine and runs setup itself. The line below is only for running setup again by hand,
in the repository you want the loop to work on:

```
bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness codex
```

It writes the forger commands to `.agents/skills/`, where Codex reads them. It
also installs the guard that refuses a worker's hand merge and push to the base
branch, as a hook file. Trust the
project and review the hook with `/hooks`.

It prints every file as `written` or `kept` and records the harness in
`.forger/workloop.config.json`, so the engine starts its workers with it. To
update later, see the update steps in [Install](reference/install.md); running the
`forger` skill again updates nothing, as it keeps the engine folder at its pinned tag.

</details>

<details>
<summary><b>Copilot</b></summary>

Not yet proven by a real run, and there is no forger plugin. The skill above
fetches the engine; the engine needs no install step. Ask the session to run the `forger` skill: it fetches the
engine and runs setup itself. The line below is only for running setup again by hand,
in the repository you want the loop to work on:

```
bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness copilot
```

It writes the forger commands to `.github/skills/`, where Copilot reads them. It
also installs the guard that refuses a worker's hand merge and push to the base
branch, as a hook file.

It prints every file as `written` or `kept` and records the harness in
`.forger/workloop.config.json`, so the engine starts its workers with it. To
update later, see the update steps in [Install](reference/install.md); running the
`forger` skill again updates nothing, as it keeps the engine folder at its pinned tag.

</details>

<details>
<summary><b>If setup says git tracks a runtime file</b></summary>

If git already tracks one of the engine's runtime files, setup (and `setup --upgrade`)
names it with the `git rm --cached` command that stops tracking it and keeps the
file. Setup never runs that command.

</details>

<details>
<summary><b>Can each worker run in a container?</b></summary>

Workers run on this machine unless you say otherwise. To run each worker in
its own container instead, add `--sandbox docker` to the setup line. The image
is yours: forger ships none, so name one in `.devcontainer/` or as
`sandbox_image` in the config, and test it with `check sandbox`. Setup records
the choice and checks that the Docker API is reachable, saying how to fix it
when it is not, rootless mode included. The [Run sandboxed](run-sandboxed.md)
guide walks through it.

Choose how the worker pays for the model with `--credential api_key` or
`--credential subscription`; for a subscription, setup says how to make a token
for headless use. Put the token in the environment that starts the run. A run
pushes with one GitHub token scoped to the repository, read from a variable or
minted per run from a GitHub App. The
[adapters reference](reference/adapters.md#credentials-in-a-sandbox) lists the
variables per harness.

</details>

## 🛠️ 3. Set up the repository

Open a session at the root of the repository you want the loop to work on and
run the setup command for your harness.

| Harness | Command |
|---|---|
| Claude Code | `/forger:setup` |
| OpenCode | `/forger-setup` |
| Codex | `$forger-setup` |
| Copilot | `/forger-setup` |

Then fill in `.forger/process.md`: what the repository is and its gotchas. The
worker treats the gotchas as rules.

<details>
<summary><b>What this prints</b></summary>

It asks for the gates command, the base branch and the tracker, and offers
skill flavours and opinion packs. It then prints every file under `.forger/`
as `written` or `kept`, and the tracker it chose and why. It never overwrites
a file, so a second run prints only `kept`.

</details>

<details>
<summary><b>Which packs it installs</b></summary>

By default it installs the `base` and `structure` packs. The structure pack keeps
the source tree's shape under a check; setup records the structure that already
exists as a baseline so the repository starts green and only improves, and it
prints any boundary groups it derived from your workspaces so you can widen them.
It also prints each folder it froze because it is over the folder limit (a new file
belongs in a subfolder) and each folder it guarded because every source file there
imports `server-only`.

</details>

<details>
<summary><b>What an empty repository also gets</b></summary>

In a repository with no source file, setup also copies the default starter: a
Bun and TypeScript skeleton with a pure `src/core/`, a `src/shell/`, tests, a CI
workflow and one journey. It sets the gates to the starter's own and installs
the `architecture`, `testing` and `journeys` packs configured for those folders.
`--starter NAME` picks a starter by name (an unknown name lists the available
ones) and `--no-starter` copies none. A repository that already has source
files gets no starter, and setup never overwrites a file the starter also ships.

</details>

<details>
<summary><b>If the intake label is missing</b></summary>

With a GitHub tracker setup also creates the intake label. To create it by hand:

```
gh label create ready-for-agent
```

</details>

## 📝 4. Plan the first tickets

Use the row for your harness.

| Harness | Command |
|---|---|
| Claude Code | `/forger:plan` |
| OpenCode | `/forger-plan` |
| Codex | `$forger-plan` |
| Copilot | `/forger-plan` |

The planner reads the repository, asks you numbered questions, each with a
recommendation, and then writes a plan doc and the tickets.

<details>
<summary><b>What this prints</b></summary>

On GitHub each ticket is an issue with the `ready-for-agent` label. The planner
ends with the goal and the tickets it created, in build order.

</details>

<details>
<summary><b>The product brief it writes the first time</b></summary>

The first time, it also writes a product brief to `docs/product.md`: who the app
is for, the few things they must be able to do, how success shows and what is
out. Setup installs the template as `.forger/templates/product.md` and never
writes the brief itself. Every ticket then says which of those journeys it
serves, or that it is upkeep. `work.ts facts --product` prints the brief and
what is missing from it.

</details>

## 🚀 5. Start the loop

Use the row for your harness.

| Harness | Command |
|---|---|
| Claude Code | `/forger:work` |
| OpenCode | `/forger-work` |
| Codex | `$forger-work` |
| Copilot | `/forger-work` |

Your session is the manager. It starts the supervisor, or attaches to the one
already running. The supervisor is a process with no AI: it starts the engine and
keeps the loop running after the session closes.

To have it survive a restart of the machine, run
`bun <plugin>/bin/work.ts supervise --unit --repos <repository>`, where
`<plugin>` is the plugin folder. It prints a service definition and installs
nothing; see [How to keep it alive](04-supervising.md#how-to-keep-it-alive).

<details>
<summary><b>What this prints</b></summary>

It prints the supervisor's pid and the first ticket, then reports each event as it
lands: a merged ticket, a halt or a stall.

</details>

<details>
<summary><b>If you run it twice</b></summary>

Run the command again at any time: it never starts a second supervisor or
engine.

</details>

## 👀 6. Watch it

The engine CLI answers the same questions from a shell. Link the launcher once,
with `bun <plugin>/bin/work.ts link`, where `<plugin>` is the plugin folder
(`plugins/forger` in a checkout of this repository). It puts `forger` in
`~/.local/bin` and says if that folder is not on your path. See
[using forger directly](using-forger-directly.md).

```
forger status
forger backlog --json
```

<details>
<summary><b>What this prints</b></summary>

`status` prints whether the engine is alive, the counters, the current ticket
and the next pick. `backlog` lists the workable tickets.

</details>

## 🩹 7. Recover from a halt

The loop halts on trouble it cannot fix alone, such as a red merge or an
authentication error. The work command and `status` print the reason. Fix the
cause first: look for a pushed branch with no merged pull request. Then clear
the halt and start again, saying why it was safe to clear. Give the issue that
fixes or tracks the cause, or, for something that was not a defect such as a
transient outage, the reason:

```
forger resume --cause <issue>
forger resume --not-a-defect "<why>"
```

Then run the work command for your harness, from the table in
[step 5](#-5-start-the-loop).

<details>
<summary><b>What this records</b></summary>

The counters reset so the next run starts fresh, but the failure is kept: the
`halt_cleared` event records it with your cause or reason, and `report` and
`retro` read it.

</details>

<details>
<summary><b>If it goes wrong</b></summary>

`resume` without either option refuses and clears nothing. A halt cleared by
removing the tracker's halt label is recorded as uncaused, and `report` lists it
under waiting on you.

</details>

## 📚 Next

- [A worked example](worked-example.md) - one ticket followed from the request to the merge, with what each step prints.
- [About forger](../ABOUT.md) - why forger works the way it does.
- [Commands reference](reference/commands.md) - every command.
- [Configuration reference](reference/configuration.md) - every config field.
