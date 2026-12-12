# Plan: lightweight decisions

The outcome of the spike [#686](https://github.com/diegoaltoworks/forger/issues/686). It lists the decisions the loop makes, says which could be made faster or cheaper, and recommends an order. It holds no code and files no ticket.

## Goal

A step that waits on a full session for a small answer costs time and spend on every ticket. This plan finds those steps and gives each the lightest decider that is still reliable: a rule first, a small model with a check second, and the session it has today where neither will do.

## What was found

- **Most decisions are code already.** The next ticket, the model tier, the stages and slots of a ticket, a flaky gate, the reduction of a verdict, what follows a failed verify, a recovery, the dependency plan and the supervisor's tick have no model in them. Determinism comes first here (ADR 0002), and the loop follows it.
- **A few full sessions give a small answer.** They are listed below.
- **No step asks a small model a narrow question.** The `fast` tier is in the config and no default uses it. A ticket's slots run inside one worker session, so one slot cannot use another tier.
- **The gain cannot be stated yet.** Time is kept for four phases of a run and not for a slot. Spend is kept for a worker's session. This spike did not confirm that the spend of a verifier or a critic is counted.

## The rules for a cheap decider

They recur in the published practice of test selection, error grouping and model routing.

1. **A rule before a model.** Where a table over facts can decide, no model is asked.
2. **A fixed set of answers, with "unsure" among them.** A decider that cannot say it does not know will guess.
3. **Unsure goes up.** To the session that decides today, or to the owner. It is never read as a yes.
4. **It may add work and may not remove it, unless a full run stands behind it.** A decider that skips a check is safe only when the whole set still runs later and a miss comes back as a ticket.
5. **It leans to the side that costs more when missed.** In doubt, the check runs and the larger tier is used.
6. **Beside before instead.** A new decider first runs beside the one trusted today. Both answers are recorded. It takes over on measured agreement, and the owner sets the bar.
7. **Every answer is an event.** What it read, what it answered and what happened after.
8. **A record names the tier and never the model** (ADR 0005).

Two findings from the published work limit the ambition. A learned router that picks a model for each task rarely beats a plain table. And a model's own statement of its confidence is too high to be used as the test for rule 3; agreement between several answers is a better one.

## The decisions

Value and cost are judgements until the measures of step 1 exist.

### Rules, with no model

| Decision | Today | Shape | Value | Risk and what holds it |
|---|---|---|---|---|
| Does a ticket need the owner's review? | The session that plans it chooses | `check ticket` requires `owner reviews` when the ticket names a path on a protected list: the approval table, a hook rule, a blocking check, a principle | High: the rule is already the owner's, in prose | Low: the rule only adds a review |
| Which gates does a diff need? | Every gate runs on every change | A table from paths to gates. A diff that touches only docs skips the gates that serve the app | High where gates are slow | A wrong skip. Held by rule 4: every gate runs on the base branch after the merge and on a schedule, and a failure there is a signal |
| Does a change touch a sensitive path? | Nobody asks | A path table in the safety pack that adds the threat note of the `risk` slot. From the spike [#673](https://github.com/diegoaltoworks/forger/issues/673) | High | Low: it only adds |
| Are two signals the same fault? | No signals yet | A fingerprint: the kind of error and the frames of the project's own code, with values removed | High: without it one fault files many tickets | A fingerprint too wide hides a second fault. It joins and never splits, and a join can be undone |
| Which tier builds a ticket? | A table over priority and effort | Left as a table. A failed run on a lower tier may be tried once on the next | Medium | Low: the budget cap holds |
| Is a failed gate flaky? | One rerun with no change, in code | Left as it is, with the record of past runs added | Low | None |

### A small model, with a check

Each of these is one question on the `fast` tier with a fixed set of answers. Code checks the answer or a person sees it.

| Decision | Today | Shape | Value | Risk and what holds it |
|---|---|---|---|---|
| Repair of a verdict's citations | A second full verifier session | A narrow ask: for each claim, the file and line or the command that shows it. The evidence check that exists today accepts or refuses each citation | Medium: a full session saved on each such verdict | Low: code checks every answer, and the verdict itself is not touched |
| Completion of a conflict block | A second full worker session | A narrow ask that fills the fields of the block from the conflict | Medium | Low: the contract of the block is checked in code |
| The kind of a new report | The manager reads each one | A narrow ask: bug, request, question, not ours or unsure. Fields of an issue form and plain rules come first | Medium | Low: a wrong label is cheap and seen. Unsure goes to the manager |
| Is a new report a copy of an open one? | The manager remembers, or does not | Code finds the nearest open issues by their words. A narrow ask says same, different or unsure. It suggests, and closes nothing | Medium | Low: closing stays the owner's |
| Did an `on` event happen? | The worker says so in its session | Left to the worker for a conflict. For a red gate the engine already knows the exit code, so it is a rule | Low | None |

### Left with the session or the person that decides today

- **Whether a criterion is met.** This is the verdict. A cheap judge has known leanings, and a verdict that passes wrongly merges. Code may take more criteria away from the verifier, as it does for those that CI proves, and may not judge the rest.
- **Build or decline.** It needs the ticket and the repository in one head.
- **The findings of a review, a risk note or a critique.** They are the judgement the slot exists for.
- **Every row of the approval table that says owner or never.** No decider of any size answers for the owner.
- **Any skip with no full run behind it.**

## What must exist first

- **Time and spend for each step.** A record for each session and each slot, with the verifier and the critic counted. Without it no change here can be shown to help.
- **A narrow ask.** One port: a question, the allowed answers, the tier, and what to do on unsure. Each ask is an event. Today a session is the only way to ask a model anything.
- **An eval for a narrow ask.** Cases with known answers, scored as the share that agree, and the share of wrong answers that were not unsure. The evals of a slot are tied to its contract, so this is a new kind of case.

## Build order

Each step is planned and ticketed only when the owner asks for it.

1. **Measure each step.** It decides whether the rest is worth building, and which first.
2. **The rules that only add.** The owner's review from a protected path, and the sensitive-path table. They carry no risk of a miss.
3. **The narrow ask, its event and its eval.** Then citation repair as the first use, beside the full session until the agreement is measured.
4. **Gates from paths.** After the scheduled full run exists, which the upkeep work of the spike [#673](https://github.com/diegoaltoworks/forger/issues/673) brings.
5. **The kind of a report and the copy of a report**, with triage as a skill.

## Out of scope

- A learned router that picks a model for each ticket.
- A decider trained on the project's own history. The history is too small to train on and too small to test on.
- Any change to who gives a verdict or who merges.

## Open questions and blockers

- The bar of agreement at which a narrow ask takes over from a full session. The owner sets it for each use, from the measures.
- Whether the gates of a diff may be skipped on a ticket's branch at all, or only ordered so that the cheap ones fail first.
