# Plan: input from an interface

The outcome of the spike [#709](https://github.com/diegoaltoworks/forger/issues/709). It says how an interface can take the owner's input without becoming a second, weaker path of authority. It holds no code and files no ticket.

Two plans go with it: [seeing the loop](plan-seeing-the-loop.md) for what is shown, and [serving the loop](plan-serving-the-loop.md) for where the data comes from.

## Goal

The owner answers the loop by typing commands. A board that shows what waits and then sends the owner back to a terminal does half the job. A board that answers by its own route does harm: two paths, two sets of refusals, two records. This plan names the inputs, which of them an interface may offer, the one path each takes, how the actor is proved and what is recorded.

## How it was studied

- A read of how the owner's word is taken today: `approve`, `send-back`, `decide`, `ui approve`, `resume`, the approval table, the tool-call rules and `desk`.
- A survey of how other loop tools, workflow engines and delivery pipelines take an approval, and where that went wrong.

## What exists

- `desk --json` lists every item that waits. Each item carries its evidence and an `answer` list: the exact commands that record each possible answer.
- Each answering command refuses a worker and writes a record. The approval table says what the supervisor may do alone.
- Nothing identifies the owner beyond who runs the command and, on the tracker, the login. `tracker.loop_logins` names the logins the loop itself acts as.
- [ADR 0025](adr/0025-a-lead-proposes-and-the-owner-bets.md), still proposed, says a sign-off is a record the engine reads before it acts.

## What the survey found

- **One action, many surfaces.** In the tools that are trusted, a button is a thin wrapper on the command the terminal runs. One mature engine goes further: a waiting step declares the shape of the answer it wants, the page draws the form from that shape, and the page, the interface for programs and the command line all send the same thing.
- **The gate is a recorded state, and the decision is an appended record.** The step that waits is in the history. The answer is added to it with the actor and a key that makes a repeat harmless. A check runs before anything is written, and a refused answer leaves no trace of having been applied.
- **The tracker is already an approval channel.** Where approval is a review on a pull request or a required reviewer on a protected step, identity, history and notification come from the tracker, and nothing local has to prove who clicked.
- **Records of approvals are the weak point.** Most tools document the button and not the record. Few say who approved what, when and against which version.
- **A local page that can act is the dangerous kind.** The published faults in local servers become serious when a route changes something. Careful tools keep the routes that stop or change things on the loopback address, behind a token, and apart from the routes that read.

## The inputs, by weight

| Input | Today | From an interface? |
|---|---|---|
| Answer a question on a ticket | `decide` | Yes |
| Approve a pull request the owner reviews, or send it back | `approve`, `send-back` | Yes |
| Accept a changed screenshot baseline | `ui approve` | Yes |
| File a request or a report | An issue on the tracker | Yes, as a link to the tracker's own form |
| Park or un-park a ticket, change its priority | Labels on the tracker | Later, through the tracker |
| Clear a halt | `resume --cause` or `--not-a-defect` | No: the terminal |
| Change a principle, the approval table, a tool-call rule or a blocking check | A pull request the owner reviews | No: a pull request |
| File a release, raise the run budget | The owner's word to the manager | No: the terminal |

The rule behind the table: an interface may offer an input when the desk lists it with an answering command, when a wrong answer can be undone by another answer, and when the evidence to judge it fits on the page. A halt fails the second and third tests. A rule fails all three.

## The recommendation

### One path

An interface never applies an answer. It asks the engine to run the command the desk names, with the text the owner typed. The command checks, refuses or records, exactly as it does from a terminal. There is no second implementation of any answer.

This needs three additions to what the desk prints, each as data:

- **The answer as a shape, not only as a line of text.** For each possible answer: the command's name, its fixed arguments, and the fields the owner fills (free text, or one of a set). An interface draws the form from this. It cannot offer an answer the desk did not list.
- **A version of the item.** A short fingerprint of what the owner is judging: for a review, the head commit of the pull request and the verdict's id.
- **A key for the answer.** Made by the interface for each attempt, so that a second send of the same answer does nothing.

### A stale view

The answering command takes the item's version and refuses when it no longer matches: the pull request has a new commit, the question has been answered, the baseline has changed again. The interface then shows the item again as it now is. The version makes one rule hold for every answer, and the refusal tells the owner what changed.

### Who is acting

Three surfaces, each with its own proof:

- **The terminal.** As today: the session's role, and a worker is refused.
- **The tracker.** The login. A review, a comment in a fixed form or a label by a login that is not one of `tracker.loop_logins` can be read as the owner's answer. This is the remote interface: it needs no server, it works from a phone, and it notifies. It is also where the proof is strongest.
- **A local page.** The token `serve` prints at start, on every request, plus the checks of where the request comes from ([serving the loop](plan-serving-the-loop.md)). The token proves "someone who could read this terminal", which is the same proof the terminal has. A worker never holds it: it is not in the environment a worker gets, and the tool-call rules refuse a worker any call to the server's address.

A route that takes input is kept apart from the routes that read, is off unless `serve` is started with a flag that turns it on, and listens on the loopback address only.

### The record

Every answer, from any surface, appends one record the engine reads before it acts:

- the item and its version;
- the answer and its text;
- the actor: the login on the tracker, or the local owner;
- the surface: terminal, tracker or page;
- the time, and the key.

This is the sign-off of ADR 0025 with two fields added. The events `approved`, `sent_back` and `answered` already exist; they gain the fields.

### A second step, by design

Clearing a halt, changing a rule and filing a release stay off every interface. An interface shows them with the evidence and the command to type. The cost is a switch of window, and the gain is that the heaviest inputs cannot be made by a click, a stale page or another site.

### A harness as the interface

The Model Context Protocol lets a tool answer "input needed" with a flat form that the harness shows. That fits `decide` and `send-back`. It is an adapter over the same commands and the same record, and it comes last: the protocol has changed its way of asking twice, and a manager session can already run the commands.

## What not to build

- A second implementation of any answer in an interface.
- A button for an input the desk does not list.
- Logins, passwords or accounts of forger's own. Identity is the tracker's, or the terminal's.
- An answer that applies with no record.
- A page that can act and is reachable from another machine.

## A decision record

Reading the tracker for the owner's answer, and taking an answer through a local server, each change how the owner's word reaches the loop. Each needs a decision record and the owner's word before it is built. ADR 0025 should be settled first, since it defines the sign-off these build on.

## Build order

1. The desk's answers as shapes, with a version for each item. The answering commands take the version and a key, refuse a stale one, and write the full record. No interface yet; the terminal gains the protection at once.
2. `/forger:desk` uses the shapes, so a session draws its questions from data.
3. The tracker as an interface for the answers in the table: a review or a comment in a fixed form by a login that is not the loop's, read by the engine as the same command.
4. The page's answers, behind the flag, after `serve` exists read-only and has been used.
5. The Model Context Protocol adapter.

Step 1 is small, changes no authority, and is needed by every later step.

## Out of scope

- Several owners, or an answer that needs more than one person.
- Input from a chat service.

## Open questions and blockers

- Which form an answer takes on the tracker: a review, a comment that starts with a fixed word, or a label. A review is the most standard; a question on a ticket has no review to give.
- Whether a page may offer `approve` for a pull request whose ticket guards a principle or a blocking check, or whether those stay in the terminal with the halt.
- ADR 0025 is still proposed.
