# About forger

This page explains the ideas behind forger. To install and start, read the
[README](README.md) and [Getting started](docs/getting-started.md).

Deterministic tools and skills that let any model forge ahead reliably:
an unattended development loop in which a worker builds one ticket at a time, a
manager turns the owner's requests into tickets and watches the work land, and
a refinement loop turns every correction and every failure into a better process.

At its core, forger reaches for determinism. Anything that must come out the
same every time is a tested command; models reason only where judgement is
needed, between hard boundaries the tools enforce. Because the decisions live in
the tools, the model and the harness that runs it are interchangeable. See
[Principles](docs/01-principles.md), principles 0 and 0a.

<p align="center">
  <a href="assets/diagrams/forger-commands-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/forger-commands-dark.svg">
      <img alt="Forger Commands: the loop's steps, each with the forger command that runs it, around the backlog and the event log." src="assets/diagrams/forger-commands-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="assets/diagrams/forger-commands-light.svg">light</a>, <a href="assets/diagrams/forger-commands-dark.svg">dark</a></p>

The loop's steps are shown with the forger command behind each. Tools are tested commands with machine-readable output that the model calls and cannot talk its way around; the model's own work is judgement between them. Read [The loop](docs/02-the-loop.md) and [Commands](docs/reference/commands.md).

The goal is a loop that heals itself, learns and adapts: each lesson climbs from
a note to a rule, a template, a check and finally a tool, until it holds without
anyone remembering it, and the process is measured by commands, not claims.

## 🧩 Skills from the community

Forger carries its own step for every judgement point, and it incorporates the
skill collections you already use. Install one, pick its flavour, and the loop
runs its skills at the stages they fit, unattended. The points where a model does
judgement work are named skill slots, and each flavour maps a collection onto them.

| Collection | What it is | Stance | Slots it fills | Harnesses |
|---|---|---|---|---|
| [agent-skills](https://github.com/addyosmani/agent-skills) | A lifecycle pack of process skills with steps, red flags and exit criteria | A human checkpoint at each phase | interview, glossary, test_first, review, diagnose, risk | several, listed on its page |
| [mattpocock-skills](https://github.com/mattpocock/skills) | Small composable skills from one engineer's daily set | Skills hold discipline, not the process | interview, glossary, test_first, review, diagnose, pr_body, retro | several, listed on its page |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) | One engineer's stack: go deep, prove every claim | Verify against the real thing; no planning skills | test_first, review, risk, retro (all by file) | several, listed on its page |

They differ in who holds the process: agent-skills walks a human through phases,
mattpocock-skills leaves the process to you, and pstack proves claims by running
them. Forger holds the process, so it takes the skills and never their routers or
loops. A `mixed` flavour takes the strongest fit per slot across all three.

Pages: [agent-skills](docs/skills/agent-skills.md), [mattpocock-skills](docs/skills/mattpocock-skills.md), [pstack](docs/skills/pstack.md), and
[automating the skills through the factory](docs/skills/README.md). The slots, the config and the presets are in the [Skill slots reference](docs/reference/skill-slots.md).

## 💡 Quality is asserted by commands

The gates a worker runs before it pushes are the gates CI runs on every push and
pull request: the workflow's step is the `gates` command from
`.forger/workloop.config.json`, verbatim, and a test fails if the two drift
apart. The job summary lists each check with the opinion ids it enforces,
whether it passed, failed or was waived, and the waivers in force, so a reader
sees which opinions hold, not just a green tick. The worker never merges: the
engine does, through `merge`, which waits for every check to finish and refuses a red PR;
a merge that lands on red anyway halts the loop.

## 👀 Who watches the loop

<p align="center">
  <a href="assets/diagrams/forger-events-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/diagrams/forger-events-dark.svg">
      <img alt="Forger Events: the loop writes each step to an append-only event log that the supervisor and the manager read." src="assets/diagrams/forger-events-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="assets/diagrams/forger-events-light.svg">light</a>, <a href="assets/diagrams/forger-events-dark.svg">dark</a></p>

The loop writes each step to an append-only event log, and the supervisor and the manager read it. The supervisor is a process with no AI: it starts and restarts engines and tells the owner when something waits. More: [Managing the loop](docs/04-managing-the-loop.md).

The roles and what each one does and never does are in the [roles table](docs/02-the-loop.md#roles).

## 📚 Read in this order

- [Getting started](docs/getting-started.md) - from nothing to a running loop.
- [A worked example](docs/worked-example.md) - one ticket, from the request to the merge.
- [Reference index](docs/reference/README.md) - the plugin: commands, configuration, tracker, skill slots, install.

1. [Principles](docs/01-principles.md) - the few ideas everything else follows from.
2. [The loop](docs/02-the-loop.md) - roles, files, states and invariants.
3. [Tickets](docs/03-tickets.md) - what a good ticket and a good PR carry.
4. [Managing the loop](docs/04-managing-the-loop.md) - the manager's playbook, layer by layer.
5. [Refining the process](docs/05-refining-the-process.md) - how the process improves itself.
6. [Failure catalogue](docs/06-failure-catalogue.md) - failures seen in real runs, their causes and their fixes.
7. [Roadmap](docs/07-roadmap.md) - what to build next.
8. [Opinion packs](docs/08-opinion-packs.md) - opinions as packs, the lock and the ladder.
9. [Structure decays between tickets](docs/09-structure.md) - why gates per ticket miss structure, and what prevents it.

[Product brief](docs/product.md) says who forger is for; [Changelog](CHANGELOG.md) lists what changed in each release; [Glossary](GLOSSARY.md) holds the vocabulary; [Decision records](docs/adr/README.md) the decisions; [Plans](docs/plans.md) the open plans; [Foundation plan](docs/archive/plan-foundation.md) the plan the foundation was built from.

The opinion packs a repository adopts are in `plugins/forger/packs/`, described in [Opinion packs](docs/08-opinion-packs.md).
