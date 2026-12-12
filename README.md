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

[Install](#-install) | [The path of a request](#-the-path-of-a-request) | [What you say](#-what-you-say) | [Why](#-why) | [When not to use forger](#-when-not-to-use-forger) | [Learn more](#-learn-more) | [Licence](#-licence)

## 📦 Install

You need [Bun](https://bun.sh), `gh` and one supported harness. In Claude Code, run:

```
claude plugin marketplace add diegoaltoworks/forger
claude plugin install forger@forger
```

To update, with no engine alive, run `claude plugin marketplace update forger` and `claude plugin update forger@forger`, then restart Claude Code.

For another harness, open its block.

<details>
<summary><b>OpenCode</b></summary>

Status: not yet proven by a real run.

```
git clone https://github.com/diegoaltoworks/forger ~/forger
# then, in your repository
bun ~/forger/plugins/forger/bin/work.ts setup --harness opencode
```

Commands: `/forger-setup`, `/forger-plan` and `/forger-work`.

To update, with no engine alive, pull the clone and run the same setup line again.

</details>

<details>
<summary><b>Codex</b></summary>

Status: not yet proven by a real run.

```
git clone https://github.com/diegoaltoworks/forger ~/forger
# then, in your repository
bun ~/forger/plugins/forger/bin/work.ts setup --harness codex
```

Commands: `$forger-setup`, `$forger-plan` and `$forger-work`.

To update, with no engine alive, pull the clone and run the same setup line again.

</details>

<details>
<summary><b>Copilot</b></summary>

Status: not yet proven by a real run.

```
git clone https://github.com/diegoaltoworks/forger ~/forger
# then, in your repository
bun ~/forger/plugins/forger/bin/work.ts setup --harness copilot
```

Commands: `/forger-setup`, `/forger-plan` and `/forger-work`.

To update, with no engine alive, pull the clone and run the same setup line again.

</details>

Setup installs the same guards in every harness. Full steps for each harness: [Getting started](docs/getting-started.md). What each harness adapter does: [Adapters](docs/reference/adapters.md).

## 🧭 The path of a request

```mermaid
flowchart LR
    A([owner: request]):::owner --> B[manager: tickets in the backlog]
    B --> C[engine: picks the next ticket]
    C --> D[worker: builds it]
    D --> E{{gates}}
    E --> F[verifier: verdict]
    F --> G[engine: squash merge]
    D -. question .-> Q([owner: answers]):::owner
    Q -.-> D
    F -. review the ticket asks for .-> R([owner: reviews]):::owner
    E -. halt .-> H([owner: clears the halt]):::owner
    classDef owner fill:#fff3bf,stroke:#b8860b,stroke-width:3px,color:#000
```

Highlighted rounded nodes are the points where the owner decides. The owner makes a request, the manager turns it into tickets, and the engine hands one at a time to a worker. The gates and the verifier's verdict decide the merge, and the owner steps in only where a question, a requested review or a halt waits. The steps in detail: [The loop](docs/02-the-loop.md).

## 💬 What you say

Open a session at the root of your repository and type the three steps in order. These are the Claude Code names.

```
You:    /forger:setup
Forger: asks for the gates command, the base branch and the tracker,
        then adds the loop's files under .forger/

You:    /forger:plan
Forger: asks you numbered questions, each with a recommendation,
        then writes a plan doc and the first tickets

You:    /forger:work
Forger: starts the supervisor, or attaches to the one running,
        then reports each merge, halt or stall
```

Your session is the manager. `/forger:work` starts the supervisor, a process with no AI. It starts the engines and keeps the loops running after the session closes. To have it survive a restart of the machine, install the service definition that `supervise --unit` prints.

When something waits for you, such as a halt, a pull request to review or a question, type `/forger:desk`. It walks you through each item and records the answer you give.

What each step prints, and what to do on a halt: [Getting started](docs/getting-started.md).

## 💡 Why

- **Determinism first.** Tested commands make every decision that must come out the same. The model only does the judgement work.
- **Quality from commands.** The worker runs the same gates as CI and merges only through a tool that refuses red.
- **Bring your own skills.** Forger has its own step for each point of judgement. You can map any installed skill onto it.

## 🚧 When not to use forger

- **You need a proven harness other than Claude Code.** Claude Code has run a real loop. The OpenCode, Codex and Copilot adapters are not yet proven by a real run.
- **You want it to deploy.** Forger merges pull requests and does not deploy.
- **You have no tracker.** It needs a backlog to build from, such as GitHub Issues.
- **You do not trust your gates.** It needs a gates command the project already trusts, because that command decides what merges.

## 📚 Learn more

| Read | For |
|---|---|
| [About forger](ABOUT.md) | The ideas, the diagrams and the opinion packs |
| [Getting started](docs/getting-started.md) | From nothing to a running loop |
| [A worked example](docs/worked-example.md) | One ticket, from the owner's request to the merge, with what each step prints |
| [Principles](docs/01-principles.md) to [Opinion packs](docs/08-opinion-packs.md) | The process, in reading order |
| [Configuration reference](docs/reference/configuration.md) | Every config field |
| [Commands reference](docs/reference/commands.md) | Every command |
| [Using forger directly](docs/using-forger-directly.md) | The `forger` launcher and the engine's commands, for looking at a loop without a session |
| [Reference index](docs/reference/README.md) | The tracker, skill slots, pipeline, adapters and engine |
| [Structure decays between tickets](docs/09-structure.md) | Why gates per ticket miss structure, and what prevents it |
| [Failure catalogue](docs/06-failure-catalogue.md) | Failures seen in real runs, and their fixes |
| [Roadmap](docs/07-roadmap.md) | What comes next |
| [Glossary](GLOSSARY.md) | The vocabulary |

## 📄 Licence

MIT. See [the licence](LICENSE).
