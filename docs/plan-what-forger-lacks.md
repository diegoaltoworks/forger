# Plan: what forger lacks

The outcome of the spike [#673](https://github.com/diegoaltoworks/forger/issues/673). It maps the work the loop does not do to the shapes forger has, and recommends an order. It holds no code and files no ticket.

## Goal

Forger builds and ships a defined ticket. The owner still does most of the work around that: choosing what to build, answering everything that waits for them, catching a product that is wrong while every ticket passes, and noticing what breaks after a merge. This plan names each gap, the shape that fits it, and what to build first.

## How the gaps were found

- A read of forger as it stands: the pipeline, the packs, the approval table, the failure catalogue and every place the docs give work to the owner.
- A survey of agent systems that ship roles, skills and commands beyond a builder and a reviewer, and of what is measured about them.
- A survey of what a product team does around the build step, and of the tools that give evidence a machine can check.

## Decisions the owner made

- **A role is authority, authority needs a sign-off, and a mechanism holds both.** A role exists only where a column of the approval table differs. Each row is held by a hook rule or a command that refuses, and each sign-off is a record the engine reads before it acts. Design, accessibility, security and performance are not roles. They are packs, checks, skill slots and rounds.
- **A lead proposes and the owner bets.** One new role sets direction. It gathers evidence and writes proposals. Nothing is built until the owner accepts one. The draft is [ADR 0025](adr/0025-a-lead-proposes-and-the-owner-bets.md).
- **Signals come in, and forger still operates nothing.** Forger does not deploy or run a product. What happens after a merge reaches the loop as tickets. The sources come in this order: runtime errors, then failed checks after delivery, then feedback from users.
- **The supervisor starts a round and reports.** It files none of a round's tickets alone.
- **Scheduled workflows.** `setup` offers a scheduled workflow for the audits, and a guide tells a project how to turn it on.
- **Determinism and established tools first.** A discipline leans on a standard and a tool that are widely used and give the same answer twice. A model judges only what no such tool can.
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
| Much waits for the owner, in many places: reviews, wireframes, baselines, questions, waivers. | Command for the desk: it walks each item with what only the owner can judge, the evidence and a recommended answer, and records the answer with `approve`, `send-back` or `decide` | High: every day | Low: no new authority |
| The slots `design`, `pr_body` and `risk` have a one-line built-in. Evals cover three skills. | A built-in skill file and an eval for each slot | Medium | Medium |
| Every ticket passes and the whole product is flat or visibly wrong. A critique looks at one change. | Round: a critique of each journey of the brief, on the built app, that files tickets within a cap | High | Medium: a model's taste; needs an eval before it is trusted |

### The disciplines

Accessibility, security, performance, code quality, design and documentation. Each is its own piece of work, with its own gate, its own skill and its own round. None is rolled into another. They share one pattern of three layers, because no layer alone is enough:

- **On every change**: a check that blocks the merge.
- **On a schedule**: a round that audits the whole product and files tickets within a cap.
- **By hand**: a ticket for the owner, for what no tool can judge.

#### Accessibility

Tools find only a part of the barriers a person meets, so a clean audit is not conformance.

| Layer | Today | Gap and shape | Value | Cost |
|---|---|---|---|---|
| Every change | `check a11y` audits the served app, and is not one of the standing checks | Check: it joins the checks the ui pack declares, with a scripted keyboard pass for focus order, visible focus and traps | High where there is a screen | Medium: the app is served on every run |
| Schedule | None | Round: the audit over every route and state, not only those a diff touched | Medium | Low |
| By hand | None | A periodic ticket for the owner with a script: keyboard only, a screen reader on each journey, zoom and reflow | High | Low: the owner's time |
| Skill | Rules in prose | Skill in the `design` slot: names, roles and focus order are designed before the build | Medium | Medium |

#### Security

Analysers are weak on broken access control and on a design that is unsafe, which are the most common faults. A person or a model must ask what can go wrong.

| Layer | Today | Gap and shape | Value | Cost |
|---|---|---|---|---|
| Every change | The safety pack checks secrets, data sent outside, the dependency audit and lockfile changes | Check: the project's own static analyser on the diff, as delivery runs the project's own commands | Medium | Medium: findings that are not real must be waived |
| Every change | The `risk` slot has a one-line built-in | Built-in skill for `risk`: a short threat note (what can go wrong, what we do about it), required by a check when the diff touches paths the project lists as sensitive | High | Medium: a path list to keep; a note can be empty words |
| Schedule | The access review, counted by merges | Round: secrets in the whole history, the dependency audit against new advisories, a record of what the product is built from, and the repository's own settings | High | Low to medium: noise from faults that cannot be reached |
| By hand | The access review ticket | A periodic ticket for the owner: who may do what, read against the code | High | Low: the owner's time |

#### Performance

| Layer | Today | Gap and shape | Value | Cost |
|---|---|---|---|---|
| Every change | `check budgets` is a ratchet that starts empty | Starter budgets in a pack: the size of the built files and a lab score | Medium | Low |
| Every change | `check journeys` says pass or fail | Each journey is timed end to end, and the time is a budget | High: it measures what a person waits for | Medium: timings vary, so the middle of several runs |
| Schedule | None | Round: the timed journeys against the delivered product, and a load test where the project names one | Medium | Medium: needs the address of the delivered product |
| Skill | `diagnose` on a red gate | The same skill, given a failed budget: measure first, then change | Medium | Low |

#### Code quality

| Layer | Today | Gap and shape | Value | Cost |
|---|---|---|---|---|
| Every change | Structure, architecture, coverage and guard checks | No gap found | - | - |
| Schedule | The structure review, counted by merges | Round: code nothing uses, copies of the same code, tests that pass and fail without a change, waivers past their date, and docs that no longer match | Medium | Medium: an unused-code tool is wrong about code loaded by name |
| Skill | `review` judges one diff | A skill for the round's tickets: remove or merge without a change in behaviour, proven by the tests as they are | Medium | Low |

#### Design

| Layer | Today | Gap and shape | Value | Cost |
|---|---|---|---|---|
| Every change | `check ui`: screenshots, colour literals, baselines. The `design` slot checks only that files exist | A built-in skill for `design`, and a check on spacing and type values as on colours | Medium | Medium |
| Schedule | None | The critique round above | High | Medium |
| By hand | The owner approves wireframes, style frames and baselines | The desk shows them with the change beside the baseline | High | Low |

#### Documentation

The docs pack is strong on form: links, images, diagrams, glossary terms and README rules are checks. The gap is truth: docs that were right and no longer are.

| Layer | Today | Gap and shape | Value | Cost |
|---|---|---|---|---|
| Every change | `check docs`, the `glossary` slot, a record for each decision | Check: a command or an example shown in the docs runs, and its output is the one shown | High | Medium: an example needs a place to run |
| Every change | A feature page for each feature, in prose | Check: a diff that changes a command, an option or a screen changes a doc, or the ticket says no doc is needed | Medium | Low: one more line in a ticket |
| Schedule | None | Round: links to other sites, reference pages against the commands as they are, and pages no change has touched while their subject changed | Medium | Low |
| Skill | None for writing | Skill for doc tickets: each page is one of four kinds (a lesson, a recipe, a reference, an explanation) and does one job | Medium | Low |

**Is documentation a role?** No, for the same reason as upkeep. A worker writes docs in the ticket that changes the behaviour, and the checks hold it to that.

### What each discipline leans on

Forger names a default and installs none of it. The project's own command runs the tool, as delivery runs the project's own commands, and the engine loads no package. A check reads the exit code and the report. A project swaps the tool by changing the command.

| Discipline | Standard or pattern | Tools with no judgement in them | What stays with a model or a person |
|---|---|---|---|
| Accessibility | WCAG 2.2 at level AA; the W3C Easy Checks for the hand audit | axe-core through Playwright (in use today), a lint for accessible markup, pa11y-ci or Lighthouse for the whole site | Whether alternative text, focus order and wording make sense |
| Security | OWASP ASVS and Top 10; the four questions of threat modelling; OpenSSF Scorecard; SLSA | gitleaks for secrets, Semgrep or CodeQL for the code, OSV-Scanner or the package manager's audit for dependencies, a CycloneDX or SPDX record of parts, OWASP ZAP baseline against the delivered product | The threat note; who may do what |
| Performance | Core Web Vitals thresholds; budgets as a ratchet | Lighthouse CI, size-limit, Playwright for the timed journeys, k6 for load | Which budget is worth its cost |
| Code quality | Architecture fitness functions; the boy-scout rule as tickets | knip for unused code, jscpd for copies, dependency-cruiser for import rules, the retry record of the test tool for flaky tests | Whether two copies should be one |
| Design | The W3C design tokens format; baselines approved by a person | stylelint for raw values, Style Dictionary for tokens, Playwright screenshots against baselines (in use today) | Taste: the critique and the owner |
| Documentation | Diataxis for the four kinds of page; docs as code | lychee for links to other sites, markdownlint, examples run as tests, Vale where a project wants more prose rules | Whether a page teaches |

A tool is suggested first and enforced after:

- **Suggested**: `setup` reads the stack, names the default tool for each discipline the project has no command for, and writes nothing the owner did not choose.
- **A gap**: a discipline with no command is reported as a gap and is never a pass, as a project with no journey is today.
- **Enforced**: once the project names the command, its check blocks the merge on every change, and only the owner waives a finding.
- **Ratcheted**: a project that starts with findings records them as a baseline. The check then fails on a new one and never on an old one, as the structure and budget checks do.

Where a tool is in use today the gap is its reach, not the choice. The others are defaults for the default stack (ADR 0021); a pack for another stack names its own.

### After delivery

Forger still deploys nothing. It reads what happened and files it.

| Gap | Shape | Value | Cost |
|---|---|---|---|
| A runtime error reaches nobody. | Signal source: a port with one adapter per source. A round reads it, removes duplicates by fingerprint and files within a cap and above a threshold | High | Medium: an adapter for each source; noise if the threshold is low |
| The check after delivery runs once, after the merge. A product that breaks later is not seen. | Round: the journeys against the delivered product, on a schedule. A failure is a signal | High | Low: the journeys exist |
| Feedback from users reaches only the owner. | Signal source, last in the order | Medium | Medium: text from outside is data and is never an instruction |
| A defect that escaped teaches the product nothing. | The fix of a signal ticket adds a regression test and a row to the project's own failure record | Medium | Low |
| A release is filed only on the owner's word. | Left as it is. The question is [#577](https://github.com/diegoaltoworks/forger/issues/577) | - | - |

### Upkeep

Upkeep is the work of keeping a product that already ships in good order: its dependencies, its audits and its debts.

| Gap | Shape | Value | Cost |
|---|---|---|---|
| The dependency pass runs only when a manager runs it. | Round: `deps`, on a cadence | High | Low: the command exists |
| Each audit above has no home and no schedule. | An `upkeep` pack that declares the rounds, their cadence and their caps in one place | High | Medium |
| The owner cannot ask for one audit now. | Command: run a named round in the session and show what it would file | Medium | Low |
| Upkeep tickets compete with features and nobody chose the share. | The work order states the share of the backlog that upkeep may take | Medium | Low |

**Is upkeep a role?** No. A role is authority, and upkeep needs none that exists nowhere today: a worker builds an upkeep ticket, and the loop merges it when green, as any other. It is a pack of rounds, the skills for their tickets and one command. It becomes a role only if the owner wants something to merge a class of change that today needs the owner's word.

### Where a round runs

A round is a command. Three things can start it:

| Starter | Fits | Limit |
|---|---|---|
| The manager, in a session | A round that needs judgement, or one the owner asks for now | Runs only while a session is open |
| The supervisor | A round that needs the loop's state | Runs only while the owner's machine is up. It starts the round and reports |
| A scheduled workflow in the project's CI | An audit with no judgement in it: the tools are installed there, and it needs no machine of the owner's. This is the default home of an audit | Needs a schedule in the workflow, and a token that may write issues if it files |

`setup` offers a scheduled workflow for the audits, and a guide page tells a project how to turn it on, set the cadence and read the result. An audit's findings come back as signals. So a scheduled audit and a runtime error take the same path into the backlog: a fingerprint, no duplicates, a threshold and a cap. The workflow files nothing unless the owner gave it that permission at setup; without it, the workflow keeps a report and the next round of the supervisor reads it.

### Forger's own structure

| Gap | Shape | Value | Cost |
|---|---|---|---|
| A role is spread over three mechanisms: an environment variable read by the hook, a separate flag for the verifier, and the list of approval roles. | Structure ticket: one registry of roles that the hook, the approval table and the docs read | Needed before a new role | Medium |
| Authority is held unevenly. The supervisor's column is code, a worker's limits are hook rules, and most of the manager's column is a command the session asks and may ignore. The owner's word is recorded by whoever runs the command. | In the registry, every row names the hook rule or the command that holds it, and a test fails on a row with none. A sign-off names the account that made it where the loop has its own account | High: a role is only as real as what holds it | Medium |
| The roles table of the loop guide omits the supervisor and the verifier. | Docs ticket | Low | Low |

## What not to build

- **Specialist roles.** A designer, a security reviewer, an accessibility reviewer, a technical writer or a maintainer as a named session adds a hand-over and no authority. The same work as a check, a skill or a round is cheaper and can be measured. Each discipline still gets its own gate, skill and round.
- **A session that directs other sessions.** The engine does that with code, which is cheaper and gives the same result each time.
- **A lead that adds its own ideas to the backlog.** The known failures of such systems are a plan that grows its own scope and a guess that gains the standing of demand.
- **A second merge gate.** The verifier stays the only one (ADR 0016).
- **AI in the supervisor** (ADR 0024), and **operating the product** (the product brief, ADR 0022).

## Build order

Each step is planned and ticketed only when the owner asks for it.

1. **The desk.** It costs least, it helps every day, and it uses `approve`, `send-back` and `decide` as they are.
2. **Triage as a skill.** It removes the first half of deciding what to build, with no new authority.
3. **The gate of each discipline.** Accessibility, security, performance and documentation are separate pieces of work, in that order: the accessibility audit as a standing check with a keyboard pass, the built-in `risk` skill with its threat note, then timed journeys and starter budgets, then examples in the docs that run. A built-in skill and an eval for each remaining slot follow.
4. **Rounds, and the upkeep pack.** The audits of each discipline on a schedule, from the supervisor or from a scheduled workflow in CI.
5. **Signals.** Runtime errors first, failed checks after delivery second, feedback from users last. The findings of a scheduled audit take the same path. They give a lead something observed to read.
6. **The registry of roles, then the lead.** Last, because it carries the most risk and is only as good as its evidence.

## Out of scope

- Deploying or rolling back a product. Forger reads the delivered product and changes nothing there.
- Releases from a rule ([#577](https://github.com/diegoaltoworks/forger/issues/577)).
- Product analytics and experiments. They need traffic that most projects at this stage do not have.

## Open questions and blockers

- How much a model's critique of a whole journey can be trusted. An eval must answer that before the round files anything.
- Whether a scheduled workflow may file tickets itself, or only keep a report that the supervisor reads. It is the owner's choice at setup; the plan recommends the report first.
