# Refining the process

The loop is only as good as the process the workers read. That process is not
designed up front; it is grown, one correction and one failure at a time. This
document is the process for growing it.

## The signals

Refinement starts from one of these signals. Each is captured the moment it
happens, not at the end of a session.

| Signal | Example | Captured as |
|---|---|---|
| **An owner correction** | "An upgrade should only be added to a record if it was paid for at the time" | the owner's words, dated, verbatim |
| **An owner standing rule** | "Make sure every ticket includes instructions to update docs, examples, help, in every language" | the owner's words, dated, verbatim |
| **A failure in a run** | a worker hung for 37 hours on a wait that matched itself | a timeline from the transcript and the logs |
| **Repeated friction** | the same CI failure found one run at a time, three tickets in a row | the tickets and runs where it recurred |
| **Cost** | a run that took twice its budget; a flaky test retried across many runs | the measurement and the command that produced it |

A signal the owner gives in passing ("good work", "that was too wordy") counts:
confirmed approaches are as worth keeping as corrections, or the process drifts
away from what already works.

## The ladder

Every captured signal becomes the cheapest durable form that will actually be
followed. Forms, from weakest to strongest:

1. **A memory note.** One fact per file, with the owner's words, why it matters
   and how to apply it. Read by the manager at the start of every session.
   Cheap, but only the manager reads it.
2. **A rule in the process doc.** Read by every worker at the start of every
   ticket. The right home for anything a worker must do differently.
3. **A section in the ticket or PR template.** Makes the rule impossible to
   forget when writing a ticket: an empty section is visible. ("Languages: none"
   is a decision; a missing "Languages" section is a gap.)
4. **A check.** A test, a lint rule, a script in the gates or CI. The rule now
   holds whether or not anyone remembers it. "A missing translation fails a
   check, not a person's memory."
5. **An engine or skill change.** For failures of the loop itself: timeouts,
   counting, process handling. Filed against the engine, with the evidence.

```mermaid
flowchart LR
    N[note] --> R[rule in the process doc]
    R --> T[template section]
    T --> C[check]
    C --> L[tool]
```

Climb only as far as the rule needs. A one-off opinion stays a note. A rule
every worker needs goes in the process doc. A rule that has been broken once
after being written down earns a template section or a check.

### Worked example: languages

- Signal: the owner's standing rule that every ticket carries instructions to
  update docs, examples and help in every language.
- Rung: a template section, because a rule a ticket author can forget needs a
  visible empty slot ("Languages: none" is a decision; a missing section is a
  gap). The parity and staleness checks then took the messages themselves up a
  rung, so they no longer depend on anyone.

### Worked example: a run that timed out after merging

- Signal: a worker merged its PR and was killed while writing its summary; the
  engine counted a failure.
- Rungs: a process rule ("push the moment the gates are green, before anything
  slow") and an engine change (count a timed-out run by its outcome), because
  the cause sat in both the worker's habit and the engine's counting.

## Two loops

A lesson lands in the project or upstream, and the difference is who else needs it.

```mermaid
flowchart TD
    SIG[signal: correction, failure, friction, cost] --> Q{holds for every project?}
    Q -- no --> P[project loop: edit the project's own installed files by PR]
    P --> PF[process.md, templates, config, checks]
    PF --> NEXT[next worker reads the better process]
    Q -- yes --> U[upstream loop: issue on forger with the evidence]
    U --> UF[forger defaults, templates, tools]
    UF --> SET[setup installs them into projects]
    SET --> PF
```

A project refines the files that setup installed into it and owns them from then
on. A lesson that is true everywhere is filed against forger, so every project
gets it at the next setup or update.

## The steps

1. **Capture** the signal verbatim, with the date and its source.
2. **Find the cause.** For a failure, build a timeline from the worker's session
   transcript (time per tool and phase) and from CI's logs. For friction, list
   every place it recurred. Do not stop at the first plausible cause; the
   37-hour hang looked like a worker bug and was an engine bug underneath.
3. **Choose the form** on the ladder.
4. **Check for an existing rule** that covers it. Update that rule rather than
   adding a second; delete rules that turned out wrong.
5. **Write it** where its readers will read it, in the owner's terms. Say why,
   so a future reader can judge edge cases instead of following blindly.
6. **Apply it now** to the open work it affects (reword open tickets, widen a
   ticket), not only to future work.
7. **Land it through the same gate as code:** a PR, reviewed or at least
   visible, so the history of the process is in git.
8. **Tell the owner** in one line what changed and where.
9. **Update the failure catalogue.** A new failure gets an issue, then an Open
   row linking it in [the failure catalogue](06-failure-catalogue.md). A failure
   seen again gets its new open issue added to its Fixed row. `forger catalogue
   --update` moves a row to Fixed once every issue in it is closed by a merged
   PR, and back to Open when one is open. Rows stay. The PR that fixes a
   failure moves its row to Fixed itself, so main never holds a stale row;
   this holds for a row the PR adds for its own issue too.

## Hygiene

Rules accrete. Without care the process doc becomes a pile of gotchas no worker
can hold in mind.

- **One rule, one place.** Other places point to it.
- **Latest decision wins.** Decisions get numbers in a decision log; a rule cites
  the number, so a later decision visibly supersedes it.
- **No transient specifics.** No counts, sizes, timings or dates in a rule; point
  at the command that computes them.
- **Gotchas are debt.** A gotcha in the process doc is a check that has not been
  written yet. Periodically turn the most-hit gotchas into checks and delete the
  prose.
- **Prune.** A rule that no worker has needed in a long time, or that a check now
  enforces, is removed.
- **Memory is not the repo.** A memory note never holds what the code or git
  already records. Notes naming files or flags are verified before they are
  relied on.

## Evals as evidence

A change that swaps the skill behind a slot, or edits a built-in skill, is
backed by `eval --slot <slot> --skill <name>`: the same fixed cases, scored by
the slot's contract validator and the case's properties. Run it for the old and
the new skill and cite the two reports in the proposal. A case a skill misses
that a real run exposed becomes a new fixture under `plugins/forger/evals/`, so
the lesson is a test of the skill rather than a sentence in a prompt.

## Measuring the process

Each question has a command that answers it over the engine's state, the logs
and CI, never a number written in a doc. What each command reports is in
[the engine reference](reference/engine.md#what-measure-reports) and the
`measure` row of [the commands](reference/commands.md).

| Question | Command |
|---|---|
| Do fewer runs time out or fail, and does a failure leave enough to diagnose? | `measure --json` |
| Does a ticket need fewer CI rounds before it merges? | `measure --json` |
| Do fewer runs build something other than the engine's pick? | `measure --json` |
| Do per-ticket cost and time fall without the budget rising? | `measure --json`, `measure --report`, `measure --diff` |
| Does the owner correct the same thing less often? | `report` |
| Does a rule catch more than it costs? | `measure --opinions`, `retro demote --list` |
| Did a process change help? | `measure --diff` between two saved reports |
| Do workers side by side buy anything? | `measure --json` |

`/forger:retro` runs these to find a cause, writes a rule record with
`retro rule`, and drafts an upstream issue with the evidence using
`retro upstream`.

## The way down

The ladder only climbs unless something takes a rung away. An opinion is a
candidate for demotion when its check never failed over at least `--min-merged`
merged tickets (a clean record that long means it catches nothing the work does
not already do), or when its failures ended waived more often than fixed (the
check is being overruled more than it is obeyed). `retro demote --list` prints
the candidates from the `measure --opinions` numbers.

`retro demote --opinion <id>` prints an issue draft with those numbers as
evidence and one proposal: one rung down, or removal for an opinion already on
the lowest rung. It files nothing and changes no pack, waiver or baseline. The
manager files the draft for the owner, and the owner decides each one.
`/forger:retro` runs the list and reports the candidates.

## Cadence

- **Immediately:** after any halt, timeout, misbuilt ticket or owner correction.
- **Periodically:** a review of the last stretch of runs: time and cost per
  ticket, failure causes, the most-hit gotchas, rules to promote or prune.
- **On demand:** when the owner asks "how do we stop this happening again".

The manager proposes; the owner approves changes to the playbook itself.

## Writing to the catalogue, an ADR or a ticket

Describe the failure in general terms. Leave out the specifics of one person's
setup: the kind of computer, how many accounts it holds, or which other projects
sit beside it. A rule rests on general grounds such as least privilege,
isolation, reproducibility and running on more than one machine.
