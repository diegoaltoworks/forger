# Plan: seeing the loop

The outcome of the spike [#707](https://github.com/diegoaltoworks/forger/issues/707). It says what a person should see of forger before using it and while it runs, and in what form. It holds no code and files no ticket.

Two plans go with it: [serving the loop](plan-serving-the-loop.md) for where the data comes from, and [input from an interface](plan-input-from-an-interface.md) for how an answer goes back.

## Goal

Forger is hard to explain. Before a first run a reader has prose and a few diagrams deep in the docs. While a loop runs the owner has terminal text. This plan names who looks, what each needs to see, the form that fits, and what to build first.

## How it was studied

- A read of what forger shows today: the README, `ABOUT.md`, the loop's docs and every read command.
- A survey of other loop tools and of two mature workflow engines: how each explains itself up front, what its board shows during a run, and what its owners report.

## What exists

- Diagrams are mermaid: two in `ABOUT.md` and several in [the loop](02-the-loop.md). The README has none.
- A running loop is read through `status`, `events`, `desk`, `report`, `measure` and `pipeline`. Each prints JSON on request.
- `desk` already has the shape the survey found in the best boards: each item that waits carries a question, a recommendation, a reason, its evidence and the commands that answer it.
- Nothing draws any of this.

## What the survey found

- **The explainer that works is small.** The tools that are easy to grasp lead with one diagram of one sample run beside the text that defines it, then one worked example. Screenshots come second. A video is rare and ages fast.
- **Every board has one lane that matters.** The boards differ in everything except a lane for what needs the owner. Owners report that review, not building, is where time goes, and that workers sit idle while an approval waits.
- **A typed question travels.** Tools that record a waiting question as data (what, why, the recommendation, the choices) show it the same way in a browser, a terminal and a chat. Tools that do not have a different prompt in each place.
- **The graph view is for the pipeline.** A graph of stages with the live one marked reads well for a fixed pipeline. For a backlog a list in order reads better than a graph.
- **Live text of a worker's session is noise.** Tools that stream it report that owners stop reading it. What owners read is the stage, the gate that failed and the cost.
- **A viewer of traces is a view for operating, not for understanding.** Tools that send traces to a viewer that exists get timing and cost for little work. Nobody learns what the tool is from a trace.

### The tools compared

| Tool | How it explains itself | What it shows during a run | How forger differs |
|---|---|---|---|
| [A self-hosted layer for tool-using sessions](https://github.com/turnstonelabs/turnstone) | A screenshot and a set of architecture diagrams | A browser page of parallel streams of work, with a risk verdict before each tool call | Forger judges the result of a ticket, not each call, and has no page |
| [A workflow engine for coding sessions](https://github.com/coleam00/Archon) | A diagram of one sample workflow beside the text that defines it | A console of runs, events and cost; a paused step shows what, why, a recommendation and the choices | The desk holds the same typed question; forger does not draw it |
| [A layer that runs many coding sessions side by side](https://github.com/ComposioHQ/agent-orchestrator) | Screenshots of each feature | A board with lanes, one of them for what needs the owner | Forger has the lane as `desk` and no board |
| [A workflow tool with a graph view](https://github.com/microsoft/conductor) | Prose and examples of the workflow file | A graph of the workflow with the live step marked, and the cost of each step | Forger has the pipeline as data and no graph |
| [An automation runtime for coding sessions](https://github.com/systeminit/swamp) | A banner, a list of claims and a manual | Traces in a viewer that exists | Forger keeps the events and exports nothing yet |
| [A terminal tool over many sessions](https://github.com/steveyegge/gastown) | Mermaid diagrams of its architecture and states | A terminal feed and a page whose buttons run its commands | The same rule forger keeps: every action is a command first |

## Who looks, and what they need

| Who | When | Needs to see | Form |
|---|---|---|---|
| A newcomer | Deciding whether to install | The path of one request, and where the owner decides | One diagram in the README |
| A newcomer | Deciding whether to trust it | One real ticket from request to merge | A worked-example page |
| An owner | Before a first run | The pipeline of their own project: stages, the skill in each slot, the gates | A diagram generated from `pipeline` |
| An owner | With a loop running | What waits for them, the ticket in flight and its stage, what is next | The board |
| An owner | Back after a day | What merged, what was set aside and why, what waits | The board's history view, and `report` |
| A person the owner shows | Any time | The result, without a terminal | A page written to a file |
| An operator | Tuning cost and time | Time and spend for each ticket and stage | `measure`, and traces in a viewer that exists |

## The views of the board

One screen, in this order of weight:

1. **Waits for you.** The desk's items, each with its question, recommendation, reason and evidence. This is the top of the page and the reason the page exists.
2. **In flight.** The ticket being built, its stage in the pipeline diagram, how long it has run, and the gates of its pull request.
3. **Next.** The backlog in the order the engine will pick, with what blocks each ticket that cannot start.
4. **Done.** What merged since the last report, and what was set aside with its reason.

A ticket opens to its own history: every event in order, the verdict, the gates, the time and the spend. The text of a worker's session is not shown.

## The forms, lightest first

1. **A diagram in a doc.** Mermaid, reviewed as text, checked by `check docs`. For what is true of every project.
2. **A diagram generated from data.** `pipeline --mermaid`. For what is true of one project. It cannot drift, because it is printed from the resolved pipeline.
3. **A page written to a file.** One command writes one HTML file from the state and the events, with no script that calls out and no process left running. It opens from disk, attaches to a pull request or a report, and can be made from the state branch of a clone. It shows the four views as they were when written.
4. **A page served live.** The same page, fed by a stream of events. It needs a process that listens, so it comes after the contract and the protections in [serving the loop](plan-serving-the-loop.md).
5. **Traces in a viewer that exists.** For the operator's question only.

A terminal view of the board is not planned: `desk`, `status` and `watch` already cover it.

## How a picture is kept true

- A picture of one project is generated, never drawn.
- A picture in a doc is mermaid text, so a change shows in a diff and `check docs` reads it.
- The page written to a file is built by a pure function from the same JSON the read commands print. Its tests are tests of that function, and a screenshot baseline holds its look, as for any screen under the ui pack.
- A worked example's samples are marked as illustrative and carry nothing that drifts.

## A documentation role

Not recommended. A role exists where authority differs and a sign-off records it ([the plan for what forger lacks](plan-what-forger-lacks.md)). Nothing here needs a session that may do what others may not. The work is tickets, and what keeps it true is checks: the docs check, generation from data and screenshot baselines. The README's picture is the one judgement, and it is the owner's review of one pull request.

## What not to build

- A board that is a second source of truth. Every view is a projection of the state and the events.
- A live stream of a worker's session.
- An animated graph of the backlog.
- A hosted service. Every form above runs on the owner's machine or from a clone.
- A video.

## Build order

1. The README's diagram ([#704](https://github.com/diegoaltoworks/forger/issues/704)), the worked example ([#705](https://github.com/diegoaltoworks/forger/issues/705)) and `pipeline --mermaid` ([#706](https://github.com/diegoaltoworks/forger/issues/706)). These are filed.
2. The page written to a file, with the four views, from the JSON the commands print today.
3. The published contract of that JSON, from [serving the loop](plan-serving-the-loop.md).
4. The page served live, read-only.
5. Answers from the page, as [input from an interface](plan-input-from-an-interface.md) allows.

Step 2 is the smallest thing that changes how a running loop is seen, and it needs no decision about a server.

## Out of scope

- The look of the board. A ticket for it carries a wireframe, as any screen does.
- A board over several owners or a team.

## Open questions and blockers

- Whether the page written to a file is attached to the report the supervisor sends, or only made on request.
- Whether the board shows several loops on one page from the start, as `report --repos` does, or one loop first.
