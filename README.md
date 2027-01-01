<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/lockup-dark.svg">
    <img alt="forger" src="assets/brand/lockup-light.svg" height="72">
  </picture>
</p>

# forger

Forger runs an unattended development loop that builds your backlog one ticket at a time. It is for developers who want a model to ship tested, reviewed pull requests while tested commands hold every decision.

[![CI](https://github.com/diegoaltoworks/forger/actions/workflows/ci.yml/badge.svg)](https://github.com/diegoaltoworks/forger/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/diegoaltoworks/forger)](https://github.com/diegoaltoworks/forger/releases/latest)
[![Licence](https://img.shields.io/github/license/diegoaltoworks/forger)](LICENSE)

[Install](#-install) | [Getting started](#-getting-started)

## 📦 Install

You need [Bun](https://bun.sh), `gh` and one supported harness.

<p align="center">
  <a href="assets/diagrams/forger-install-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/forger-install-dark.svg">
      <img alt="The three install steps: add the skills in a terminal, install forger once in a session, set up each project in a session" src="assets/diagrams/forger-install-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="assets/diagrams/forger-install-light.svg">light</a>, <a href="assets/diagrams/forger-install-dark.svg">dark</a></p>

1. Add the skills, in a terminal, once. It leaves the forger skills in your harness.

   ```
   npx skills add diegoaltoworks/forger
   ```

2. Install forger, in a session, once on the machine. It writes the engine into a folder in your home and nothing into a repository.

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

   If setup prints a `coverage` line or the tracker is `local`, do [the two extra steps](docs/getting-started.md) before you commit.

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

In Claude Code, step two also installs the forger plugin with its own plugin commands. Restart Claude Code after it. The plan and work commands come from the plugin, and setup writes no copy into the repository.

The skills tool reports installs by default; set `DISABLE_TELEMETRY=1` to turn that off.

To install forger as a plugin, or to run setup by hand, see [Install](docs/reference/install.md).

## 🚀 Getting started

Before planning, set each project up: run the setup command in a session in that project, once per project.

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

Then open a session at the root of your repository and plan, then work.

The exchange below uses the Claude Code spelling.

```
You:    /forger:plan
Forger: asks you numbered questions, each with a recommendation,
        then writes a plan doc and the first tickets

You:    /forger:work
Forger: starts the supervisor, or attaches to the one running,
        then reports each merge, halt or stall
```

<details>
<summary>Command by harness</summary>

| Harness | Plan | Work |
|---|---|---|
| Claude Code | `/forger:plan` | `/forger:work` |
| Copilot, OpenCode | `/forger-plan` | `/forger-work` |
| Codex | `$forger-plan` | `$forger-work` |

</details>

Your session is the manager. `/forger:work` starts the supervisor, a process with no AI. It starts the engines and keeps the loops running after the session closes. To have it survive a restart of the machine, run `forger supervise --install --repos PATH,PATH`, which writes and enables the service.

When something waits for you, such as a halt, a pull request to review or a question, type `/forger:desk`. It shows an overview, takes one answer for the easy items, asks the rest one at a time and records what you say.

What each step prints, and what to do on a halt: [Getting started](docs/getting-started.md).

## 🧭 Forger Commands

<p align="center">
  <a href="assets/diagrams/forger-commands-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/forger-commands-dark.svg">
      <img alt="Forger Commands: the loop's steps, each with the forger command that runs it, around the backlog and the event log." src="assets/diagrams/forger-commands-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="assets/diagrams/forger-commands-light.svg">light</a>, <a href="assets/diagrams/forger-commands-dark.svg">dark</a></p>

The owner says what to build and the manager writes tickets into the backlog. The loop runs unattended: the engine picks a ticket and a worker builds it. The project's gates and CI check it, and the verifier judges it by the ticket. The merge refuses red or unverified work, and the engine reads the outcome from facts before the next pick. Red gates and an unmet verdict go back to the worker. Read [The loop](docs/02-the-loop.md) and [Commands](docs/reference/commands.md).

## 📡 Forger Events

<p align="center">
  <a href="assets/diagrams/forger-events-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/forger-events-dark.svg">
      <img alt="Forger Events: the loop writes each step to an append-only event log that the supervisor and the manager read." src="assets/diagrams/forger-events-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="assets/diagrams/forger-events-light.svg">light</a>, <a href="assets/diagrams/forger-events-dark.svg">dark</a></p>

The loop writes each step to an append-only event log, and the supervisor and the manager read it. The supervisor restarts the loop and tells the owner when it needs input, and the owner's answers reach the log through the manager. More: [Managing the loop](docs/04-managing-the-loop.md).

## 💡 Why

- **Determinism first.** Tested commands make every decision that must come out the same. The model only does the judgement work.
- **Quality from commands.** The worker runs the same gates as CI. The engine, not the worker, verifies and merges, and it refuses red.
- **Bring your own skills.** Forger has its own step for each point of judgement. You can map any installed skill onto it.

## 🚧 When not to use forger

- **You need a proven harness other than Claude Code.** Which harnesses a real run has proven is in the [adapters reference](docs/reference/adapters.md#guards).
- **You do not trust your gates.** It needs a gates command the project already trusts, because that command decides what merges.

## 📚 Learn more

| Read | For |
|---|---|
| [About forger](ABOUT.md) | The ideas, the diagrams and the opinion packs |
| [Getting started](docs/getting-started.md) | From nothing to a running loop |
| [A worked example](docs/worked-example.md) | One ticket, from the owner's request to the merge, with what each step prints |
| [Principles](docs/01-principles.md) to [Structure decays between tickets](docs/09-structure.md) | The process, in reading order |
| [Configuration reference](docs/reference/configuration.md) | Every config field |
| [Commands reference](docs/reference/commands.md) | Every command |
| [Run sandboxed](docs/reference/run-sandboxed.md) | Running each worker in a container |
| [Using forger directly](docs/reference/using-forger-directly.md) | The `forger` launcher and the engine's commands, for looking at a loop without a session |
| [Reference index](docs/reference/README.md) | The tracker, skill slots, pipeline, adapters and engine |
| [Failure catalogue](docs/06-failure-catalogue.md) | Failures seen in real runs, and their fixes |
| [Roadmap](docs/07-roadmap.md) | What comes next |
| [Glossary](GLOSSARY.md) | The vocabulary |

## 📄 Licence

MIT. See [the licence](LICENSE).
