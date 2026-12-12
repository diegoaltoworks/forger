# Plan: serving the loop

The outcome of the spike [#708](https://github.com/diegoaltoworks/forger/issues/708). It says how forger should serve what it knows, so that any interface can read it without the engine knowing which interface it is. It holds no code and files no ticket.

Two plans go with it: [seeing the loop](plan-seeing-the-loop.md) for what is shown, and [input from an interface](plan-input-from-an-interface.md) for how an answer goes back.

## Goal

A board in a browser, a viewer of traces, a panel in an editor and another program all need the loop's data. Today the data is reached by running a command in the repository, and the shape of what the command prints is promised nowhere. This plan names the read needs, the mechanism that fits each, and the order to build them in.

## How it was studied

- A read of what the engine writes and prints: the state record, the event log, the `StateStore` port and every read command.
- A survey of how other loop tools and two mature workflow engines serve their boards.
- A read of the standards that could carry the data: OpenTelemetry, the Model Context Protocol, two protocols for sessions that talk to a front end or to each other, a standard event envelope, and server-sent events.
- A read of the published advisories on development servers that listen on a local port.

## What exists

- The engine appends typed events and keeps a state record, in files or on the state branch ([ADR 0015](adr/0015-loop-state-lives-on-a-state-branch-and-in-the-tracker.md)), behind the `StateStore` port.
- `status`, `orient`, `events`, `desk`, `report`, `pipeline`, `facts` and `measure` print JSON. `await-event` and `watch` block until something happens. `status` and `report` can read the state branch of a clone.
- The supervisor is a process with no model in it, and it already reads several loops ([ADR 0024](adr/0024-the-supervisor-is-a-process-and-the-manager-is-a-session.md)).
- No schema is published for any of this, no version is stated, and nothing listens on a port.

## What the survey found

Four designs recur, and the tools that last combine the second with one of the others.

1. **A local process serves snapshots over HTTP and changes over a one-way stream.** The most common design. The tools that chose a two-way socket use it only for a live terminal.
2. **An append-only event log is the truth and every view is a projection of it.** This gives replay and an audit for free. Forger already has the log.
3. **State in files or in git, with every interface a peer reader.** The cheapest. Any interface can attach, and nothing has to be running.
4. **Send traces out and let a viewer that exists be the interface.** Read-only by nature.

Two findings bear on the choice:

- In the most careful tool, the command line is itself a reader of the same interface the board reads. There is one shape, not two.
- A local page with no protection is a known class of fault. A page on any site the owner visits can reach a server on the owner's machine unless the server checks who is calling. Published advisories cover [a build tool whose server let any site read it](https://github.com/evanw/esbuild/security/advisories/GHSA-67mh-4wv8-2f99) and [a coding tool whose local server led to code execution](https://nvd.nist.gov/vuln/detail/CVE-2026-49471).

## The read needs

| Need | What it is | Today |
|---|---|---|
| The state now | What runs, what is next, what waits for the owner | `status`, `desk`, `orient`, `pipeline` |
| Changes as they happen | Each event as it lands | `events`, `await-event`, `watch` |
| History and measures | What happened to a ticket, and time and spend | `events`, `report`, `measure` |
| Evidence | A verdict, a diff image, the gates of a pull request | Paths and links in `desk` and `facts` |

## The recommendation

**The contract comes first, and it is not a server.** The JSON the read commands print, and each event, become a published contract: a schema for each, one version for the set, and a test that fails when a shape changes and the version does not. Reference docs are generated from the schemas. Every mechanism below carries this contract and adds nothing to it.

Then each need takes the lightest mechanism that serves it:

| Need | Mechanism | Why |
|---|---|---|
| Any need, no process | The commands, and the state branch of a clone | Works today; works when no engine is alive; a page can be written to a file from it |
| The state now, for a page | A local HTTP server that answers a read with exactly what the command prints | One shape for the terminal and the page |
| Changes as they happen | Server-sent events from the same server, each event numbered by its place in the log | A browser reconnects by itself and names the last number it saw, so nothing is missed and nothing is invented |
| History and measures | An OpenTelemetry export, as a projection of the event log | Timing and spend in viewers that exist |
| A harness as the interface | A Model Context Protocol server, as an adapter over the same reads | Every harness that speaks it becomes a viewer |

### OpenTelemetry: yes, as an export

- **What it gives.** A ticket becomes a trace and each stage a span, with time and spend as attributes. A project that already runs a collector sees its loops beside its product, with no interface from forger.
- **What it cannot give.** It is one-way. It has no question "what is the state now", no list of what waits for the owner, and no way back for an answer. It is not the contract.
- **How.** A projector reads the event log and posts the standard JSON form over HTTP to a collector the project names. It needs no library: the wire format is plain JSON, and the standard library does not state support for Bun.
- **Which names.** The standard names for model work are still marked as in development and have moved once. The export uses forger's own names for the loop (ticket, stage, gate, verdict), adds the standard names where they fit, and states which version of them it follows.
- **When.** After time and spend are kept for each step, which [the plan for lightweight decisions](https://github.com/diegoaltoworks/forger/issues/686) also asks for. Before that a trace has little to show.

### A server on Bun: yes, read-only, and not first

- **Who serves.** A command of its own that only reads, such as `serve`. Not the engine: an engine ends between runs, and a board must still answer. The supervisor may start it, as it starts engines, so one address covers every loop it holds.
- **What it serves.** The contract, a stream of events, the evidence files the desk names, and the board's page. Nothing else.
- **With no engine alive** it serves the last state and says that nothing runs. From a clone it serves the state branch.
- **The runtime covers it.** The standard server of the runtime does routes, streams, static files and a local socket. No framework is needed.

### Protections of a local server

All of these, from the first version:

- It listens on the loopback address only. The runtime's default is every address, so the address is set and a test holds it.
- It takes a port the system picks, and prints the address with a token made for that start. Every request carries the token. The token is not in a file that git tracks.
- It checks the `Host` header against the address it printed, and the `Origin` header against its own page. It sends no header that lets another site read it.
- It serves only paths the contract names. An evidence path is resolved inside the repository and refused otherwise.
- It has no route that changes anything. Input is the subject of [the other plan](plan-input-from-an-interface.md).

### What is never served

- A secret, a token or an environment value.
- The text of a worker's session.
- A path outside the repository.
- The owner's setup: accounts, other projects, the machine's name.

### What is declined

- **A two-way socket.** Nothing a board reads needs it.
- **A database for the board.** The event log and the state record are the store.
- **A protocol for a session that talks to a front end** as the contract. It is shaped around one conversation and its messages. A loop of tickets fits it only through its escape hatches. An adapter can come later if a front end that speaks it is worth serving.
- **A protocol for sessions that talk to each other.** It is meant for work handed between systems. Its names for the states of a piece of work are a useful check on forger's own.
- **The standard event envelope as a requirement.** Forger's events gain an id and a version, which is the useful part. The full envelope can be a projection if a reader asks for it.
- **A hosted service.**

## A decision record

The published contract and the process that listens each need a decision record before they are built: the first because it is a promise to every reader, the second because it is the first time forger listens on a port. Drafts belong with the tickets that build them, once the owner has read this plan.

## Build order

1. The contract: schemas for the read commands and the events, one version, the test that holds them, generated reference docs. Events gain a number and a version.
2. The page written to a file, from [seeing the loop](plan-seeing-the-loop.md), as the first reader of the contract.
3. `serve`: reads and the stream of events, with every protection above, and the board's page.
4. The supervisor starts `serve` for the loops it holds.
5. The OpenTelemetry export, once time and spend are kept for each step.
6. The Model Context Protocol adapter, read-only.

Step 1 is worth doing even if nothing after it is built: the manager, the supervisor and every script already depend on these shapes.

## Out of scope

- Reading from another machine. Every step above is for the owner's machine or a clone. Reaching a loop from elsewhere goes through the tracker.
- Several owners with different rights.

## Open questions and blockers

- Whether `serve` is started by `/forger:work` with the supervisor, or only on request.
- Whether the contract's version is the plugin's version or its own.
