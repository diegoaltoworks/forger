# A worked example

This page follows one small ticket through the loop, from the owner's words to the merge. Each section says what happens and who does it, gives the command that shows it, and a shortened sample of what the command prints. For the rules behind each step and the diagrams of the whole path, read [The loop](02-the-loop.md).

The samples are illustrations: written by hand and shortened, with no date, no count that will drift and no machine path. Your own output has more lines and different values. The one exception is the pipeline sample in section 3, which `check docs` runs and compares with what the command prints. In the commands, `<plugin>` is the plugin folder, as in [Using forger directly](using-forger-directly.md#link-the-launcher).

The ticket is the third request of the sample product of [ADR 0012](adr/0012-a-sample-product-repository-proves-forger-off-itself.md), a link stash: reject a link that is already saved, and say which one.

## 1. The owner's request

The owner states what they want in their own words and, in the planning session, answers a few questions. The planner, run as `/forger:plan`, turns the request into tickets.

```
/forger:plan Saving the same link twice should be refused, and tell me which one it matches.
```

```
Planned 1 ticket from the request.
  Reject a link already saved, saying which one
  serves journey: keep a link for later
```

## 2. The ticket as filed

The planner files the ticket on the tracker with the intake label, with acceptance criteria that a command can check. `ticket` prints it.

```
bun <plugin>/bin/work.ts ticket 3
```

```
# Reject a link already saved, saying which one

labels: ready-for-agent, P2, effort:small

## What to build
Saving a link whose address is already saved is refused, and the message names
the saved link it matches.

## Acceptance
- [ ] `bun test links` exits 0, including a test that saves one address twice
- [ ] the refusal text contains the title of the saved link
- [ ] Gates green

## Blocked by
none
```

## 3. The pick

The engine, a process with no model, reads the backlog, skips what is blocked or held for the owner, and picks the next ticket by its order rules. `backlog` shows the order and `pipeline` shows the stages that ticket will pass through.

```
bun <plugin>/bin/work.ts backlog
```

```
next: issue-3  Reject a link already saved, saying which one
```

`pipeline --issue 3` reads the ticket's labels from the tracker, so it is an illustration too:

```
bun <plugin>/bin/work.ts pipeline --issue 3
```

```
flavour default@1
intake (plan) -> gate: check docs
plan (auto-plan) -> gate: backlog --json
build (auto-ticket) -> gate: gates
...
```

Without `--issue` the command needs no tracker and resolves the stages for a ticket with no labels. That form is run by `check docs` from the repository root, with the slots under each stage left out:

```sh run
bun plugins/forger/bin/work.ts pipeline | grep -v '^  '
```

```output
flavour default@1
intake (plan) -> gate: check docs
plan (auto-plan) -> gate: backlog --json
build (auto-ticket) -> gate: gates
review (auto-ticket) -> gate: contract review_findings
risk (auto-ticket) -> gate: contract risk_report
pr (auto-ticket) -> gate: rebase
verify (verify) -> gate: verify --json
merge (auto-ticket) -> gate: merge --json
critique (critique) -> gate: contract critique
retro (retro) -> gate: check
```

## 4. The worker's build and its gates

The engine starts one worker in its own worktree. The worker, a model session running `/forger:auto-ticket`, reads the ticket and the code, writes the failing test first, makes it pass and runs the gates. The engine records what happened as facts rather than taking the worker's word. `status` shows the run while it is going.

```
bun <plugin>/bin/work.ts status
```

```
engine: alive
ticket: issue-3  (worker running)
gates:  last run green
next:   none queued behind it
```

## 5. The pull request

When the gates are green the worker pushes the branch and opens one pull request that closes the issue. `facts` reads the branch, the issue and the pull request from the tracker and changes nothing.

```
bun <plugin>/bin/work.ts facts --pr 12
```

```
pr: 12  open  branch feat/issue-3
closes: issue 3
ci: success
```

## 6. The verifier's verdict

A fresh model session, which has not seen the worker's reasoning, checks the pull request's head against each acceptance criterion. "Gates green" is decided from the head's CI checks and not by the model. Its verdict is recorded for that head.

```
bun <plugin>/bin/work.ts verify --pr 12
```

```
verdict for the head of pr 12: pass
  criterion 1  pass  the test saves one address twice and expects the refusal
  criterion 2  pass  the refusal text names the saved link's title
  criterion 3  pass  checks green on this head
```

## 7. The merge

`merge` waits for every check and squash-merges only a pull request that passes and has a verdict for its current head. A push after the verdict makes it stale and the merge refuses. The engine then counts the ticket as completed.

```
bun <plugin>/bin/work.ts merge --pr 12
```

```
pr 12 merged (squash)
issue 3 closed by the merge
```

`events` lists what the engine recorded.

```
bun <plugin>/bin/work.ts events
```

```
completed  issue-3
```

## 8. The report

At any time, `report` says what merged, what is in progress, what is next and what waits for the owner, so the owner reads one page instead of a log.

```
bun <plugin>/bin/work.ts report
```

```
merged
  issue-3  Reject a link already saved, saying which one
in progress
  none
next
  issue-4  Search saved links by title and tag
waiting on you
  none
```

## 9. A step that stops for the owner

Some tickets are not the loop's to decide: a design the owner reviews, a question only they can answer, a halt. The loop leaves the item for the owner and carries on with other work. `desk` lists everything that waits, with the evidence and the command that answers each item.

```
bun <plugin>/bin/work.ts desk
```

```
1. question  issue 9
   Which provider sends the weekly digest?
   recommendation: the one already used for sign-in emails
   answer: bun <plugin>/bin/work.ts decide 9 "<text>"
```

The `/forger:desk` command walks through the same list one item at a time and records each answer with the command the item names. The owner can also run the command by hand:

```
bun <plugin>/bin/work.ts decide 9 "Use the provider already used for sign-in emails."
```

```
recorded under Decisions of issue 9
```

The next worker reads the answer as part of the ticket and builds on it.
