# Plan: what forger lacks

The outcome of the spike [#673](https://github.com/diegoaltoworks/forger/issues/673). It maps the work the loop does not do to the shapes forger has, and recommends an order. It holds no code and files no ticket.

## Goal

Forger builds and ships a defined ticket. The owner still does most of the work around that: choosing what to build, answering everything that waits for them, catching a product that is wrong while every ticket passes, and noticing what breaks after a merge. This plan names each gap, the shape that fits it, and what to build first.

## How the gaps were found

- A read of forger as it stands: the pipeline, the packs, the approval table, the failure catalogue and every place the docs give work to the owner.
- A survey of agent systems that ship roles, skills and commands beyond a builder and a reviewer, and of what is measured about them.
- A survey of what a product team does around the build step, and of the tools that give evidence a machine can check.

## Decisions the owner made

- **A role is authority.** A role exists only where a column of the approval table differs. Design, accessibility, security and performance are not roles. They are packs, checks, skill slots and rounds.
- **A lead proposes and the owner bets.** One new role sets direction. It gathers evidence and writes proposals. Nothing is built until the owner accepts one. The draft is [ADR 0025](adr/0025-a-lead-proposes-and-the-owner-bets.md).
- **Signals come in, and forger still operates nothing.** Forger does not deploy or run a product. What happens after a merge reaches the loop as tickets. The sources come in this order: runtime errors, then failed checks after delivery, then feedback from users.
- **The supervisor starts a round and reports.** It files none of a round's tickets alone.
- **The build order below**, with the desk first and the lead last.
- **The terms below.**

## The frame

The surveys agree with the first decision. A persona with a job title and no other difference gives no measured gain. Three things do: a fresh context, a limit on what a session may do, and a check that does not depend on the session that did the work. A published study of failures in multi-agent systems found that teams of personas fail often and gain little over one agent, and that an independent check of the result is the step that helps ([the study](https://arxiv.org/abs/2503.13657)). Forger already has that step in the verifier.

So each gap takes the lightest shape that closes it:

| Shape | Use it when |
|---|---|
| Check | A command can decide it and exit non-zero. |
| Round | A pass must run on a schedule and file tickets within a cap. The access review, the structure review and the dependency pass are rounds already. |
| Signal source | A fact arrives from outside the repository and must become one ticket, once. |
| Skill slot | A model must judge, inside a stage of the pipeline, and a project may swap the skill. |
| Command | The owner starts it and it needs the owner in the session. |
| Role | The work needs authority no present role has. |

## New terms

Each is added to the glossary by the ticket that builds it.

- **Lead**: a session that proposes what to build and builds nothing.
- **Pitch**: a lead's proposal: the problem, the evidence, the appetite, the options and what is out.
- **Appetite**: the most a pitch may cost, in tickets and in spend, stated before any work.
- **Bet**: the owner's acceptance of a pitch at its appetite.
- **Signal**: a fact from outside the backlog (a runtime error, a failed check after delivery, a piece of feedback) that arrives as one ticket with a fingerprint.
- **Round**: a pass that runs on a schedule and files tickets within a cap.
- **Desk**: everything that waits for the owner, walked in one session.

## The gaps

Value and cost are judgements. Cost counts the build, the noise it can make and what it adds to every run.

### Before a feature is defined

| Gap | Shape | Value | Cost |
|---|---|---|---|
| Nobody but the owner proposes what to build. | Role `lead`, a pitch with `check pitch`, a bet | High: the owner's largest task | High: a third column of the approval table, a registry of roles first |
| Triage of a new report is done by hand each time: confirm it in the code, draft the tickets, draft the reply. | Skill slot `triage` in the intake stage, used by the manager | High | Low: no new authority; the reply stays the owner's |
| No check that a ticket serves the product brief. | Check: a ticket names a journey of the brief, or says it is upkeep | Medium | Low |
| A proposal can rest on a guess that reads like a fact. | Check: every claim in a pitch is marked observed, with a link, or assumed | High for a lead, none without one | Low |

### While it is built

| Gap | Shape | Value | Cost |
|---|---|---|---|
| The accessibility audit exists and is not one of the standing checks. It reads the page and does not use the keyboard. | Check: the audit joins the checks the ui pack declares, with a scripted keyboard pass. Round: a hand audit ticket for the owner, like the access review | High where there is a screen | Medium: needs the app served on every run |
| The `risk` slot has no built-in skill. Nothing asks what can go wrong in a change to sign-in, input, secrets or data. | Built-in skill for `risk`: a short threat note, required by a check when the diff touches paths the project lists as sensitive | High | Medium: a path list to keep; a note can be empty words |
| Static analysis is not an opinion of any pack. | Check in the safety pack that runs the project's own analyser, as delivery runs the project's own commands | Medium | Medium: findings that are not real must be waived |
| No performance opinion. The budget ratchet starts empty. | Starter budgets in a pack: the size of the built files and a lab score, through `check budgets` | Medium | Low |
| The slots `design`, `pr_body` and `risk` have a one-line built-in. Evals cover three skills. | A built-in skill file and an eval for each slot | Medium | Medium |
| Every ticket passes and the whole product is flat or visibly wrong. A critique looks at one change. | Round: a critique of each journey of the brief, on the built app, that files tickets within a cap | High | Medium: a model's taste; needs an eval before it is trusted |
| Much waits for the owner, in many places: reviews, wireframes, baselines, questions, waivers. | Command for the desk: it walks each item with what only the owner can judge, the evidence and a recommended answer, and records the answer with `approve`, `send-back` or `decide` | High: every day | Low: no new authority |

### After it ships

| Gap | Shape | Value | Cost |
|---|---|---|---|
| A runtime error, a failed check after delivery and a user's feedback reach nobody. | Signal source: a port with one adapter per source. A round reads it, removes duplicates by fingerprint and files within a cap and above a threshold | High | Medium: an adapter for each source; noise if the threshold is low |
| Rounds run only when a manager session runs them. | The supervisor starts the rounds that need no judgement, on a cadence in the config, and reports. It files none of their tickets alone | High: the loop keeps itself fed | Medium: a new row of the approval table |
| A defect that escaped teaches the product nothing. | The fix of a signal ticket adds a regression test and a row to the project's own failure record | Medium | Low |
| A release is filed only on the owner's word. | Left as it is. The question is [#577](https://github.com/diegoaltoworks/forger/issues/577) | - | - |

### Forger's own structure

| Gap | Shape | Value | Cost |
|---|---|---|---|
| A role is spread over three mechanisms: an environment variable read by the hook, a separate flag for the verifier, and the list of approval roles. | Structure ticket: one registry of roles that the hook, the approval table and the docs read | Needed before a new role | Medium |
| The roles table of the loop guide omits the supervisor and the verifier. | Docs ticket | Low | Low |

## What not to build

- **Specialist roles.** A designer, a security reviewer or an accessibility reviewer as a named session adds a hand-over and no authority. The same work as a check, a skill or a round is cheaper and can be measured.
- **A session that directs other sessions.** The engine does that with code, which is cheaper and gives the same result each time.
- **A lead that adds its own ideas to the backlog.** The known failures of such systems are a plan that grows its own scope and a guess that gains the standing of demand.
- **A second merge gate.** The verifier stays the only one (ADR 0016).
- **AI in the supervisor** (ADR 0024), and **operating the product** (the product brief, ADR 0022).

## Build order

Each step is planned and ticketed only when the owner asks for it.

1. **The desk.** It costs least, it helps every day, and it uses `approve`, `send-back` and `decide` as they are.
2. **Triage as a skill.** It removes the first half of deciding what to build, with no new authority.
3. **Standing quality.** The accessibility audit as a standing check with a keyboard pass, the built-in `risk` skill with its threat note, starter performance budgets, then a built-in skill and an eval for each remaining slot.
4. **Rounds from the supervisor.** It starts a round and reports what the round found.
5. **Signals.** Runtime errors first, failed checks after delivery second, feedback from users last. They give a lead something observed to read.
6. **The registry of roles, then the lead.** Last, because it carries the most risk and is only as good as its evidence.

## Out of scope

- Deploying, rolling back or watching a product.
- Releases from a rule ([#577](https://github.com/diegoaltoworks/forger/issues/577)).
- Product analytics and experiments. They need traffic that most projects at this stage do not have.

## Open questions and blockers

- How much a model's critique of a whole journey can be trusted. An eval must answer that before the round files anything.
