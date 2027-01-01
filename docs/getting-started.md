# Getting started

This page starts after the install. It walks plan, work and what to do on a halt, and says what each command prints so you know it worked. The install is the three steps in the [README](../README.md#-install), with the detail in the [install reference](reference/install.md).

<p align="center">
  <a href="../assets/diagrams/forger-install-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../assets/diagrams/forger-install-dark.svg">
      <img alt="The three install steps: add the skills in a terminal, install forger once in a session, set up each project in a session" src="../assets/diagrams/forger-install-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="../assets/diagrams/forger-install-light.svg">light</a>, <a href="../assets/diagrams/forger-install-dark.svg">dark</a></p>

Setup runs in each project, once, in a session in that project:

1. Switch to a branch: `git switch -c forger-setup`. Setup refuses on the base branch.
2. Run setup: `/forger-setup` (`$forger-setup` in Codex).
3. Review what it wrote. Fill in `.forger/process.md`: what the repository is and its gotchas. The worker treats the gotchas as rules.
4. If setup prints a `coverage` line, set the first baseline. Run the tests with
   coverage (`bun install && bun test --coverage --coverage-reporter=lcov` in a
   starter project), then `forger check coverage --update`. Without a baseline
   the gates fail.
5. If the tracker is `local`, delete `example_ticket` from
   `.forger/backlog.json`. The loop builds every ticket in that file.
6. Commit the files, open a pull request and merge the pull request. Workers build from the remote base branch, so they see only what is merged.

Claude Code can also install forger as a plugin, the route by hand; see the [install reference](reference/install.md#install-and-update).

Each worker can also run in a container: see [Run sandboxed](reference/run-sandboxed.md).

## 🛠️ 1. What setup left

<details>
<summary><b>If setup says git tracks a runtime file</b></summary>

If git already tracks one of the engine's runtime files, setup (and `setup --upgrade`)
names it with the `git rm --cached` command that stops tracking it and keeps the
file. Setup never runs that command.

</details>

<details>
<summary><b>What setup printed</b></summary>

It asks for the gates command, the base branch and the tracker, and offers
skill flavours and opinion packs. It then prints every file under `.forger/`
as `written` or `kept`, and the tracker it chose and why. It never overwrites
a file, so a second run prints only `kept`.

</details>

<details>
<summary><b>If the product has screens</b></summary>

Choose the `product` flavour and the `ui` pack (`setup --flavour product --packs base,structure,ui`).
The plan step then shows you a finished frame to approve, not a grey wireframe.
[Design skills](skills/design-skills.md) lists the skills it uses and how to install them.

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

## 📝 2. Plan the first tickets

In a session at the root of the repository:

```
/forger:plan
```

<details>
<summary>Command by harness</summary>

| Harness | Command |
|---|---|
| Claude Code | `/forger:plan` |
| Copilot, OpenCode | `/forger-plan` |
| Codex | `$forger-plan` |

</details>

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

## 🚀 3. Start the loop

```
/forger:work
```

<details>
<summary>Command by harness</summary>

| Harness | Command |
|---|---|
| Claude Code | `/forger:work` |
| Copilot, OpenCode | `/forger-work` |
| Codex | `$forger-work` |

</details>

Your session is the manager. It starts the supervisor, or attaches to the one
already running. The supervisor is a process with no AI: it starts the engine and
keeps the loop running after the session closes.

To have it survive a restart of the machine, run
`forger supervise --install --repos <repository>`. It writes and enables the service;
see [How to keep it alive](04-managing-the-loop.md#how-to-keep-it-alive).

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

## 👀 4. Watch it

The engine CLI answers the same questions from a shell. The install skill put `forger` on your path, and `forger install` brings every part of forger to one version when you update. See [using forger directly](reference/using-forger-directly.md).

```
forger status
forger backlog --json
```

<details>
<summary><b>What this prints</b></summary>

`status` prints whether the engine is alive, the counters, the current ticket
and the next pick. `backlog` lists the workable tickets.

</details>

## 🩹 5. Recover from a halt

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

Then run the work command again, from
[step 3](#-3-start-the-loop).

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

## 🔄 6. Update forger

In a session at the root of a project that is set up:

```
/forger:update
```

<details>
<summary>The update command in each harness</summary>

| Harness | Command |
|---|---|
| Claude Code | `/forger:update` |
| Copilot, OpenCode | `/forger-update` |
| Codex | `$forger-update` |

</details>

It shows what will change and asks once. To move the engine under a running
loop, it lets the ticket in progress end, pauses the loop and stops the
supervisor. After the update it starts them again. A halt that stood before
stays. It upgrades the project's packs by pull request.

When only the packs are behind and an engine is running, it stops. Run it again
after the engine ends.

<details>
<summary><b>If each project needs its own version</b></summary>

Commit a release tag in `.forger/engine-version`, and install that version with
`forger install --engine <tag>`. To move the project later, change the tag,
install it and run the update command there. See
[one engine version per project](reference/install.md#one-engine-version-per-project).

</details>

## 📚 Next

- [A worked example](worked-example.md) - one ticket followed from the request to the merge, with what each step prints.
- [About forger](../ABOUT.md) - why forger works the way it does.
- [Commands reference](reference/commands.md) - every command.
- [Configuration reference](reference/configuration.md) - every config field.
