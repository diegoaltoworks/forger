# Plan: one loop that runs anywhere

The outcome of the spike [#942](https://github.com/diegoaltoworks/forger/issues/942). It holds no code and files no ticket.

**Recommendation: build in this order: trust, isolation, CI, many machines, many repositories.** Each step relies on the one before it. One engine stays in charge of each repository, wherever its workers run.

## Decisions for the owner

| Decision | Recommendation |
|---|---|
| The order of the steps | [Take the order above](#1-the-order). |
| How machines share one repository | [One engine with remote workers](#2-how-machines-share-one-repository), not a lease for each ticket. |
| Where an unattended engine runs | [A long-lived machine first](#3-where-it-runs). Add CI jobs for a repository that has little work. |
| Who may write the state branch | [Only the engine's own identity](#4-secrets-and-sign-in). Do this before a verdict moves there. |
| Which GitHub credential a worker gets | [A GitHub App installation token](#4-secrets-and-sign-in), with only the permissions a worker needs. |
| The mission line | [Add the proposed line](#7-the-mission) to the product brief. |

## 1. The order

| Step | Why it is here | Ticket |
|---|---|---|
| 1. Trust | The worker starts its own verify and merge. Each later step takes the worker further from the owner's sight, so the engine must decide first. | [#813](https://github.com/diegoaltoworks/forger/issues/813) |
| 2. Isolation | A worker on a shared or unattended host must not reach that host. The `docker` sandbox exists but no merged ticket proves it. | [#311](https://github.com/diegoaltoworks/forger/issues/311) |
| 3. CI | It is the first host with nobody present. It needs trust for its merges and isolation for a pull request's code. | [#300](https://github.com/diegoaltoworks/forger/issues/300) |
| 4. Many machines | CI shows which local files a second host cannot see. Remote workers need the same answer. | none |
| 5. Many repositories | A campaign spreads a fault of any loop to every repository. It needs loops that are already safe to leave. | none; drafts in [its plan](plan-many-repositories.md) |

What exists for the later steps:

- The state branch holds the state, the events and a lease, so one engine at a time owns a repository ([ADR 0015](adr/0015-loop-state-lives-on-a-state-branch-and-in-the-tracker.md)).
- The sandbox seam names a `remote` backend that is not built ([ADR 0019](adr/0019-workers-run-in-a-sandbox-behind-an-adapter.md)).
- A second machine can take over a repository. It cannot share the work.

## 2. How machines share one repository

| | One engine, remote workers | Several engines, a lease for each ticket |
|---|---|---|
| Who picks, verifies and merges | One engine | Each engine, for its own tickets |
| Conflicts | The scheduler of [ADR 0011](adr/0011-parallel-workers-scheduled-around-conflicts.md) sees all work in flight | Engines must share that view through the state branch |
| Merges | One at a time, by one decider | Two engines can merge on a base that the other moved |
| State | As today | Counters, halt rules and the event log need rules for concurrent writes |
| Loss of the engine's host | All work stops until the lease expires and another engine takes it | Only that engine's tickets stop |
| New work | A `remote` sandbox: start, end, collect output, redact | A lease for each ticket, and a shared scheduler |

**Recommendation: one engine.** Merges and conflicts then have one decider. The `docker` sandbox is already close to a remote worker: it mounts nothing from the host, clones from origin and copies the engine in. A Docker daemon on another machine can be the first remote backend. Nobody has proven this.

**What would prove it wrong.** Change to several engines if a replay shows one of these:

- Workers wait while tickets are ready, because the one engine is busy with verify or merge.
- The loss of the engine's host stops the loop more often than any other cause.
- A remote worker cannot be ended at its deadline, or its output cannot be redacted before it is stored.

## 3. Where it runs

The prices exclude model spend, which does not depend on the host. Read each price at its source before you rely on it.

| | Scheduled CI job | Long-lived machine | Container service |
|---|---|---|---|
| Example | GitHub-hosted `ubuntu-latest` | A basic cloud server, 4 vCPU and 8 GiB | AWS Fargate, 2 vCPU and 8 GB, always on |
| Rough cost | Free for a public repository. A private one pays $0.006 for each minute, rounded up for each job | $48 for each month | About $0.12 for each hour, about $85 for each month of 730 hours |
| Source | [price of a minute](https://docs.github.com/en/billing/reference/actions-runner-pricing), [billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) | [server price](https://www.digitalocean.com/pricing/droplets) | [Fargate price](https://aws.amazon.com/fargate/pricing/) |
| Cold start | A new machine for each job. This repository's CI job waited seconds to start, and about a minute or less passed before its gates began | None | The image is pulled for each task. AWS reports one sample task that started 60 seconds after its creation, with lazy loading |
| Source | Measured: `gh api repos/{owner}/{repo}/actions/runs/<id>/jobs` | Not applicable | [AWS on lazy loading](https://aws.amazon.com/blogs/aws/aws-fargate-enables-faster-container-startup-using-seekable-oci/) |

For a private repository, a supervisor tick of one minute or less every 15 minutes is 2,880 minutes in 30 days, or $17.28. Each hour of a worker adds $0.36.

### What each breaks

The supervisor today is one long process beside the engine, on one disk.

| The supervisor assumes | Scheduled CI job | Long-lived machine | Container service |
|---|---|---|---|
| A process that stays and follows events | Breaks. Only `supervise --once` fits, and the events wait for the next tick | Holds | Holds |
| A start on a schedule or on a restart | A schedule can be late or dropped, and GitHub disables it in a public repository with no activity ([events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)) | `supervise --install` | The service's restart rule replaces `--install` and `--detach` |
| Verdicts, worktrees and iteration logs on disk | Breaks. Each job starts empty | Holds | Breaks when a task is replaced |
| A lease that a dead local process frees at once | Breaks. A new host waits until the lease expires | Holds | Breaks in the same way |
| A worker with no time limit from the host | A job ends after 6 hours ([limits](https://docs.github.com/en/actions/reference/limits)) | Holds | Holds |
| A push that starts CI | Events from the job's `GITHUB_TOKEN` do not start runs, or wait for approval ([token](https://docs.github.com/en/actions/concepts/security/github_token)). Use an App token | Holds | Holds |
| A Docker daemon for the `docker` sandbox | Present on the hosted Linux image; not proven with forger | Present | Fargate gives no privileged containers ([differences](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-tasks-services.html)), so each worker must be its own task |

**Recommendation: a long-lived machine first.** It breaks none of these. CI comes next, with one scheduled job for the tick and one dispatched job for each ticket, as [#300](https://github.com/diegoaltoworks/forger/issues/300) plans. A container service needs the `remote` backend, so it comes last.

## 4. Secrets and sign-in

Nobody is present to sign in, so each credential is made before the run and passed as an environment variable.

| Credential | A worker gets it | It lasts |
|---|---|---|
| GitHub App installation token | Yes, for the one repository | [1 hour](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) |
| Fine-grained personal access token | Yes, when `credentials.github.source` is `env` | Until its expiry date |
| Model API key | Yes | Until it is revoked |
| Subscription token ([how it is made](reference/adapters.md#credentials-in-a-sandbox)) | Yes, in place of the key | One year for the default harness: [source](https://code.claude.com/docs/en/authentication) |
| App id and private key | Never. The engine keeps them | Until the key is removed |

Two gaps matter when nobody watches:

- A run lasts up to `limits.timeoutMinutes`, and a project can raise it past the life of an installation token. The engine then needs a way to give a running worker a new token, or must refuse the setting.
- A worker's minted token is limited to the repository, but not in its permissions. It holds every permission of the App.

### What a stolen worker could do

- Spend the model budget or the subscription until the credential is revoked.
- Read the repository, and push any branch that no rule protects.
- Push the state branch: change the state, the events or the lease, and so stop or steal the loop.
- Edit issues: add the intake label, or write text that reads as the owner's decision.
- Post the `forger/verify` status, if its token has the permission to write statuses.

**Recommendations:**

1. Give the worker App and the engine App two identities, as [#813](https://github.com/diegoaltoworks/forger/issues/813) begins to do. Mint the worker's token with a named list of permissions, without statuses.
2. Protect the base branch and the state branch with rules that only the engine's identity passes.
3. Give each unattended loop its own model credential with a spend limit, so that one revocation stops one loop.

## 5. Watch, answer and halt from elsewhere

| The owner wants to | Today, from a phone or browser | Today, from another clone |
|---|---|---|
| Watch | The pinned loop issue, its comments, and the `supervise.notify_command` messages | `status --from branch`, `report`, `desk` |
| Answer a question | A comment on the issue. The loop needs the answer under Decisions | `decide <n> "<text>"`, `approve`, `send-back` |
| Halt | Add the label `halted` to the loop issue | `halt "<why>"` |
| Resume | Remove the label | `resume --cause <issue>` or `--not-a-defect "<why>"` |

Limits:

- The label exists only with a tracker.
- A halt that the engine wrote to its local `HALT` file, because the tracker did not answer, is cleared only on that host.
- The engine reads the label between steps. It does not end a run in progress.
- Iteration logs stay on the engine's host. A job on a CI host loses them unless it saves them, and they can hold private text.
- Check `desk` and `decide` from a second clone as part of the CI proof. Nothing proves them there today.

## 6. One proof for every step

Each step passes the same test, on the [sample repository](adr/0012-a-sample-product-repository-proves-forger-off-itself.md):

1. Start from one fixed commit.
2. File the same requests with `replay --file requests.json`.
3. Run the loop in the new place, with the same gates.
4. Compare the measures of ADR 0012 with the last step's report.
5. Offer the same bad merges. The loop must refuse each one:
   - a pull request with a red gate;
   - a pull request that fails one acceptance criterion;
   - a head that changed after its verdict;
   - a verdict or a status that a worker wrote;
   - a change that loosens a guard;
   - an owner-review ticket with no word from the owner.

The first draft below makes item 5 a command. Until then it is not a proof.

## 7. The mission

A proposed line for `docs/product.md`, under "What they must be able to do". The owner decides. This spike does not edit the brief.

> Run the loop where they choose (their machine, CI, several machines, several repositories) with the same gates and the same refusals.

The "Out" section of the brief keeps hosted services for later. This line does not change that.

## Out of scope

- Engine code, config and workflows.
- A hosted app ([#301](https://github.com/diegoaltoworks/forger/issues/301)).
- Several engines for one repository, unless a proof above calls for them.
- A choice of cloud vendor. The prices above are examples.

## Open questions

- Can a dispatched CI job be a worker of an engine that runs elsewhere, or must the engine run in CI too?
- Should a verdict be stored on a protected branch, or should the engine verify again when it cannot find one?
- What spend limit can a subscription have? Its plan bounds it, not the config.

## Drafted tickets

Steps 1 to 3 have tickets. These are for many machines and many repositories, with the proof that every step uses. File them after #813 merges. The [campaign plan](plan-many-repositories.md#drafted-tickets) already drafts the build of step 5, so only its proof is here.

### The bad merges are replayed and each is refused
Priority: P1
Phase: enforcement

#### Problem

Each step claims the same guarantees, and no command offers a bad merge to a loop to show that it is refused.

#### What to build

`forger replay --refusals [--json]`. It builds each bad merge of section 6 as data and asks the merge decision for its answer. It fails when one is accepted. The cases and the judgement are pure, in `plugins/forger/engine/src/replay/refusals.ts`, with tests in `plugins/forger/engine/src/replay/refusals.test.ts`.

#### Acceptance

- [ ] The test `each bad merge is refused` in `plugins/forger/engine/src/replay/refusals.test.ts` passes
- [ ] The test `an accepted bad merge fails the replay` in `plugins/forger/engine/src/replay/refusals.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The command registry, the command reference and the sample repository's proof steps.

#### Blocked by

none

### A second host can trust a verdict
Priority: P2
Phase: expand

#### Problem

A verdict is a file on one disk. A new CI job or another machine cannot read it, and a branch that a worker can push cannot hold it safely.

#### What to build

Store each verdict on the state branch, with the head commit that it judged. `merge` accepts it only when the branch is protected so that only the engine's identity can push it; otherwise the engine verifies again. The decision is pure, in `plugins/forger/engine/src/loop/verdict-trust.ts`, with tests in `plugins/forger/engine/src/loop/verdict-trust.test.ts`. The safety reference says how to protect the branch.

#### Acceptance

- [ ] The test `a verdict on an unprotected branch is verified again` in `plugins/forger/engine/src/loop/verdict-trust.test.ts` passes
- [ ] The test `a verdict for an older head is refused` in `plugins/forger/engine/src/loop/verdict-trust.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The state store port and both its adapters, the home of each forger file, `setup` and the safety reference.

#### Blocked by

The bad merges are replayed and each is refused

### A worker runs on a Docker daemon on another machine
Priority: P2
Phase: expand

#### Problem

All workers run on the engine's machine, so a second machine adds no capacity.

#### What to build

The config names a remote Docker daemon for workers. The `docker` backend starts, ends and removes containers there, redacts their output and records the host in each event. A daemon that cannot be reached is an infrastructure error, not a worker failure. The choice of daemon is pure, in `plugins/forger/engine/src/adapters/docker-plan.ts`, with tests in `plugins/forger/engine/src/adapters/docker-sandbox.test.ts`.

#### Acceptance

- [ ] The test `a worker on a remote daemon is ended at its deadline` in `plugins/forger/engine/src/adapters/docker-sandbox.test.ts` passes
- [ ] The test `an unreachable daemon is an infrastructure error` in `plugins/forger/engine/src/adapters/docker-sandbox.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The configuration and adapter references, the sandbox guide, `check sandbox` and the shared package caches, which become one set for each daemon.

#### Blocked by

A second host can trust a verdict

### A campaign is proven on two copies of the sample repository
Priority: P3
Phase: expand

#### Problem

The campaign drafts are tested as pure decisions. Nothing shows one change reaching two real loops.

#### What to build

After the campaign drafts are built, run one campaign over two copies of the sample repository. Record the child tickets, the merged pull requests and one halt on equal failures in `docs/reference/campaign-proof.md`.

#### Acceptance

- [ ] `grep -c "Proven" docs/reference/campaign-proof.md` prints a number of at least 1
- [ ] `bun plugins/forger/bin/work.ts check docs` exits 0

#### Knock-on

The reference index.

#### Blocked by

The bad merges are replayed and each is refused
