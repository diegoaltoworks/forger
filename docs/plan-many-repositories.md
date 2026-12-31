# Plan: one change across many repositories

The outcome of the spike [#959](https://github.com/diegoaltoworks/forger/issues/959). It holds no code and files no ticket.

**Recommendation: a command.** The owner starts a **campaign** in one home repository. `forger campaign` takes an inventory, files one child ticket in each repository and keeps one row for each. The loop of each repository builds its own child ticket. The owner chooses whether to take this shape.

## Goal

A runtime upgrade or a new shared check reaches every repository that needs it. The work survives a restart, never waits on one repository, and stops before a fault in the instructions spreads.

A loop owns one repository. `supervise --repos` watches several loops and `report --repos` joins their reports. Neither holds a goal that spans them.

## Terms

The ticket that builds a term adds it to the glossary.

- **Campaign**: one change that the owner wants in many repositories, with its inventory, its scope and its limits.
- **Home**: the repository that holds the campaign.
- **Row**: what the campaign knows about one repository.
- **Cause**: why a row cannot move, as a kind from a fixed list.

## 1. Command, round or ticket type

A command. The [shapes of forger](plan-what-forger-lacks.md#the-frame) say to use one when the owner starts the work and it needs the owner in the session. A campaign starts on the owner's word, and the owner opens it past the first group.

| Shape | Why not |
|---|---|
| Round | A round runs on a schedule, files within a cap and has no end. A campaign has an inventory and an end. |
| Ticket type that files children | It gives a worker write access to other trackers. The home loop would hold a ticket open for the whole campaign, which is waiting on every repository. |
| Signal source | It turns one outside fact into one ticket. The campaign borrows its fingerprint, so that a child is filed once. |
| Role | A campaign needs one new row of the approval table, not a new column. |

The child ticket is an ordinary ticket. So the engine, the gates, the verifier and the merge rules of each repository apply without change.

```mermaid
flowchart LR
  O["owner"] --> D["campaign definition"]
  D --> I["inventory: one row per repository"]
  I --> A["campaign advance"]
  A --> T["child ticket in each tracker"]
  T --> L["that repository's loop"]
  L --> S["campaign status and report"]
  S --> A
```

`campaign advance` does one pass and exits: it reads each row, then files what the limits allow. It never waits. The owner or a manager runs it again.

The approval table gains one action, `file_campaign_tickets`. The manager does it and reports, and only for a campaign that the owner approved. The supervisor files none.

### The definition

The definition is `.forger/campaigns/<id>.json` in the home, so a pull request reviews it. It holds:

- the goal, in the owner's words;
- the inventory query;
- the terms that find work already open;
- the child ticket, as a template that names the repository;
- the first group and the limits;
- the scope: for each repository, who may merge, who may deploy, whether to leave it alone, and the owner's words that say so.

A repository that the scope does not name gets the narrowest rights: the owner merges and nothing deploys.

### The inventory

The query is a `gh search code`, `gh search repos` or `gh repo list` call. The command runs it without a shell and refuses any other program.

- The command refuses a result that reaches the limit it asked for, because the list may be cut short.
- `gh` says that its code search uses a legacy engine and can differ from the web. So `status` runs the query again, and shows each new match and each merged repository that still matches.
- A repository that leaves the result keeps its row. A list never shrinks by itself.

## 2. What holds the state

Three places, each with one kind of fact:

| Fact | Home |
|---|---|
| Goal, query, scope, limits, the owner's words | the definition, on the main branch of the home |
| The inventory snapshot, the row of each repository, the halt | the state store of the home, as [ADR 0015](adr/0015-loop-state-lives-on-a-state-branch-and-in-the-tracker.md) places machine-written files |
| Ticket, pull request, head commit, checks, labels | the tracker of each repository, read again on each pass |

A row holds the repository, the child ticket, the pull request, the head commit, the checks, the delivery and the cause. Each child ticket carries a marker with the campaign and the repository. If the home loses its rows, `advance` finds the children by the marker and builds the rows again. It files no child twice.

`report --repos` can show it. `report` in the home gains a `campaigns` section: the count of rows in each state, then the open causes grouped, largest first. `report --repos` carries that section, tagged by the home. A repository with no checkout on the machine still appears, because its row is in the home.

**Privacy.** The definition and the rows name repositories. The command refuses a public home when any repository in the inventory is private.

## 3. A repository with no loop

A repository has a loop when its base branch holds `.forger/workloop.config.json`. The row of a repository without one has the mode `external`. The campaign tracks it and never merges or deploys it, because no gate and no verifier of forger ran there.

- By default, `advance` files the child issue without the intake label, for a person or another agent.
- For a change that a script can make, run a tool below with the branch name `campaign/<id>`. The row finds the pull request by that branch.
- To bring the repository into the loop, run `setup` there. That is the owner's choice and a change of its own.

## 4. What stops damage

| Guard | Rule |
|---|---|
| First group | `advance` files only the first group, one repository by default. The rest opens when each of those rows is merged and delivered where delivery applies, and the owner says so. |
| Limit on work in flight | A limit on child tickets and pull requests that are open and have no cause. A row with a cause does not count, so one repository never holds the others. |
| Halt on equal failures | A set number of rows with the same cause halts the campaign. Only the owner clears it. |
| Halt reaches filed work | A halt removes the intake label from each child that no worker has claimed. |
| Work already open | Before it files, `advance` searches the open issues and pull requests of the repository. A match makes the cause `existing_work` and files nothing. |
| Base branch | If a check fails on the pull request and on the base branch, the cause is `base_red`. It does not count towards the halt. |
| Permission | The `Merge` section of each child follows the scope. The campaign never loosens a repository's own rule. |
| Deploy | Where a repository delivers after a merge, the child says `owner reviews` unless the scope allows deploys. Its row lists the commits on the base that the last recorded delivery does not hold, or says that none is recorded. |
| Template | `advance` checks the form of the child with the rules of `check drafts` before it files. The engine of each repository runs `check ticket` before a pick, and a refusal is the cause `ticket_refused`. |
| Dry run | `advance --dry-run` prints what it would file and writes nothing. |

The causes are a fixed list, so that "equal" needs no judgement:

| Cause | Counts towards the halt |
|---|---|
| `checks_failed`, keyed by the name of the check | yes |
| `verify_failed` | yes |
| `declined`, keyed by blocked, too large or unclear | yes |
| `worker_stopped` | yes |
| `ticket_refused` | yes |
| `base_red` | no |
| `existing_work` | no |
| `no_permission` | no |

## 5. Tools to lean on

Forger builds the campaign state and leans on these for the edit. It installs none of them.

### Tool: [multi-gitter](https://github.com/lindell/multi-gitter)

Runs a script in many repositories and opens a pull request in each. It has a dry run, finds repositories by code or repository search, and can merge. **Use it** for a scripted change in `external` repositories. Do not turn on its auto-merge.

### Tool: [turbolift](https://github.com/Skyscanner/turbolift)

Clones a listed set of repositories, commits, opens pull requests and reports their status. Its advice is to start with a small subset and to space out the pull requests. It keeps its campaign in a local folder. **Take its advice**, and use it where the edit needs hands. Its state does not replace the rows.

### Tool: [Renovate](https://docs.renovatebot.com/configuration-options/)

Opens dependency update pull requests in each repository, from shared presets. It limits open pull requests for one repository, not across them. **Use it** for a version bump that it already knows. A campaign is for a change that needs a person's or a worker's judgement.

### Tool: [OpenRewrite](https://docs.openrewrite.org/)

Applies recipes that rewrite source and keep its format. The open tooling works on one repository at a time. **Use it** inside a child ticket, when a recipe exists for the upgrade.

### Tool: [GitHub reusable workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)

One workflow file that many repositories call. **Use it** for a new shared check: the child ticket adds only the caller, and a later change to the check needs no campaign.

### Tool: [Sourcegraph Batch Changes](https://sourcegraph.com/docs/batch-changes)

Makes and tracks one change across many repositories from a written spec. It needs a Sourcegraph instance. **Not a default**: forger adds no service to run.

## Out of scope

- A tool of forger's own that edits code across repositories.
- A campaign that the supervisor starts or advances by itself.
- A merge or a deploy of a pull request that no loop built.
- Order between repositories, such as a library before the services that use it. Run one campaign, then the next.
- Trackers other than GitHub, until the first campaign works.
- A dashboard.

## Build order

The drafts below are in order. The draft that adds `file_campaign_tickets` changes the approval table, which only the owner may change. File its ticket with `Merge: owner reviews`.

## Open questions and blockers

- The owner chooses the shape. This plan recommends the command.
- Whether the default first group of one repository is enough, or the first group should hold one repository of each kind.
- How often a supervisor may run `advance`, if it ever does. That would make it a round.

## Drafted tickets

### campaign check refuses a definition that is not safe to run
Priority: P2
Phase: expand

#### Problem

A campaign has no written form, so nothing can check its inventory, scope or limits before it writes to other repositories.

#### What to build

The definition `.forger/campaigns/<id>.json` and `forger campaign check <id> [--json]`. The parser and the rules are pure, in `plugins/forger/engine/src/campaign/definition.ts`, with tests in `plugins/forger/engine/src/campaign/definition.test.ts`. The command refuses a missing part, a query that is not `gh search code`, `gh search repos` or `gh repo list`, and a scope entry without the owner's words. Add the terms of this plan to the glossary and record the shape as a decision.

#### Acceptance

- [ ] The test `a query that runs another program is refused` in `plugins/forger/engine/src/campaign/definition.test.ts` passes
- [ ] The test `a repository the scope does not name may not be merged or deployed by the campaign` passes
- [ ] The test `a scope entry without the owner's words is refused` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The command registry, the command reference, the glossary, the decision records and the list of files forger owns.

#### Blocked by

none

### campaign inventory keeps one row for each repository
Priority: P2
Phase: expand

#### Problem

A list made from memory misses repositories, and a list held in a session is lost at a restart.

#### What to build

`forger campaign inventory <id> [--json]` runs the query and writes the rows through the state store of the home. The merge of an old and a new inventory is pure, in `plugins/forger/engine/src/campaign/inventory.ts`, with tests in `plugins/forger/engine/src/campaign/inventory.test.ts`. It refuses a result that reaches the limit, and a public home when a repository is private.

#### Acceptance

- [ ] The test `a repository that leaves the query result keeps its row` in `plugins/forger/engine/src/campaign/inventory.test.ts` passes
- [ ] The test `a result that reaches the limit is refused` passes
- [ ] The test `a public home with a private repository is refused` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The state store port and both its adapters, the home of each forger file and the command reference.

#### Blocked by

campaign check refuses a definition that is not safe to run

### campaign advance files the first group and reads each row
Priority: P2
Phase: expand

#### Problem

Nothing files the child tickets or follows them, so the owner tracks each repository by hand.

#### What to build

`forger campaign advance <id> [--dry-run] [--json]`, `forger campaign open <id>` to record the owner's word past the first group, and `forger campaign status <id> [--json]`. The plan of a pass is pure, in `plugins/forger/engine/src/campaign/advance.ts`, with tests in `plugins/forger/engine/src/campaign/advance.test.ts`. It files only the first group until the owner opens the campaign, keeps the limit on work in flight, searches for work already open, marks each child, and refuses a template that the rules of `check drafts` refuse. The `Merge` section follows the scope. Add `file_campaign_tickets` to the approval table: the manager does it and reports, and the supervisor may not.

#### Acceptance

- [ ] The test `only the first group is filed before the owner opens the campaign` in `plugins/forger/engine/src/campaign/advance.test.ts` passes
- [ ] The test `a second pass files no child twice` passes
- [ ] The test `open work in a repository files nothing` passes
- [ ] The test `a repository that delivers without a deploy right gets owner reviews` passes
- [ ] The test `a dry run writes nothing` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The approval table and its guide, the command reference, the tracker adapter for a repository other than the current one, and a guide page for a campaign.

#### Blocked by

campaign inventory keeps one row for each repository

### A campaign halts on equal failures
Priority: P2
Phase: expand

#### Problem

A fault in the instructions repeats in every repository, and a red base branch reads as a fault of the change.

#### What to build

The causes and the halt, pure, in `plugins/forger/engine/src/campaign/causes.ts`, with tests in `plugins/forger/engine/src/campaign/causes.test.ts`. `advance` sets the cause of each row from the tracker and the checks, halts at the limit, removes the intake label from unclaimed children, and `forger campaign resume <id>` clears the halt on the owner's word.

#### Acceptance

- [ ] The test `equal failed checks halt the campaign at the limit` in `plugins/forger/engine/src/campaign/causes.test.ts` passes
- [ ] The test `a check that also fails on the base branch does not count` passes
- [ ] The test `a row with a cause does not count as work in flight` passes
- [ ] The test `a halt removes the intake label from unclaimed children` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The command reference and the guide page for a campaign.

#### Blocked by

campaign advance files the first group and reads each row

### report shows each campaign and its grouped causes
Priority: P2
Phase: expand

#### Problem

`report --repos` shows each loop and no goal that spans them.

#### What to build

A `campaigns` section in `report` and in `report --repos`: rows by state, then causes grouped, largest first. The grouping is pure, in `plugins/forger/engine/src/campaign/summary.ts`, with tests in `plugins/forger/engine/src/campaign/summary.test.ts`.

#### Acceptance

- [ ] The test `causes are grouped with the largest first` in `plugins/forger/engine/src/campaign/summary.test.ts` passes
- [ ] The test `report --repos tags a campaign with its home` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The report shape, its text form, `plugins/forger/engine/src/supervisor/multi.test.ts` and the command reference.

#### Blocked by

campaign advance files the first group and reads each row

### A campaign tracks a repository that has no loop
Priority: P3
Phase: expand

#### Problem

A repository without a loop drops out of the campaign.

#### What to build

The mode `external` in `plugins/forger/engine/src/campaign/advance.ts`. The child has no intake label, the row finds a pull request by the branch `campaign/<id>` or by its closing reference, and no forger command merges it.

#### Acceptance

- [ ] The test `an external child gets no intake label` in `plugins/forger/engine/src/campaign/advance.test.ts` passes
- [ ] The test `an external row finds its pull request by the campaign branch` passes
- [ ] The test `merge refuses the pull request of an external row` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The merge command and the guide page for a campaign.

#### Blocked by

campaign advance files the first group and reads each row
