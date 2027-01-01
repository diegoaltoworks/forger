# Decision records

Every decision record, in order, with a note where a later record overrides part of one or its paths are older than a move.

| No. | Record | Status | Note |
|-----|--------|--------|------|
| 0001 | [GitHub Issues are the backlog](0001-github-issues-are-the-backlog.md) | Accepted | |
| 0002 | [Determinism first, reasoning between the boundaries](0002-determinism-first.md) | Accepted | |
| 0003 | [Opinions ship as packs](0003-opinion-packs.md) | Accepted | Names paths under `.claude/` that record 0009 moved to `.forger/`. |
| 0004 | [The engine is laid out by domain, with the layer in the path](0004-engine-layout-by-domain.md) | Accepted | Names paths under `.claude/` that record 0009 moved to `.forger/`. |
| 0005 | [Any model, any harness: forger names roles, not models](0005-any-model-any-harness.md) | Accepted | |
| 0006 | [The architecture pack holds folder structure](0006-architecture-pack-holds-folder-structure.md) | Accepted | Names paths under `.claude/` that record 0009 moved to `.forger/`. |
| 0007 | [A spec pack keeps requirements checked, backed by SLCR](0007-spec-pack-requirements-that-stay-checked.md) | Accepted | |
| 0008 | [The engine picks the ticket; the worker builds it or declines on the record](0008-the-engine-picks-the-worker-builds-or-declines.md) | Accepted | Record 0020 overrides the part on a stop that belongs to one ticket. |
| 0009 | [Forger's files live in .forger/, and the harness is an adapter](0009-forger-files-live-in-dot-forger.md) | Accepted | |
| 0010 | [An independent verifier checks acceptance before merge](0010-an-independent-verifier-checks-acceptance-before-merge.md) | Accepted | Record 0020 overrides the part on a stop that belongs to one ticket. Record 0027 overrides the part where the worker runs `verify` and `merge`. |
| 0011 | [Parallel workers, scheduled around conflicts](0011-parallel-workers-scheduled-around-conflicts.md) | Accepted | |
| 0012 | [A sample product repository proves forger on something that is not forger](0012-a-sample-product-repository-proves-forger-off-itself.md) | Accepted | |
| 0013 | [The measures report cost and rework per merged ticket](0013-measures-report-cost-and-rework-per-merged-ticket.md) | Accepted | |
| 0014 | [Brand rasters come from the SVGs through resvg](0014-brand-rasters-come-from-svg-through-resvg.md) | Accepted | |
| 0015 | [Loop state lives on a state branch and in the tracker](0015-loop-state-lives-on-a-state-branch-and-in-the-tracker.md) | Accepted | |
| 0016 | [The pipeline is data, resolved per ticket from a flavour](0016-the-pipeline-is-data-resolved-per-ticket-from-a-flavour.md) | Accepted | |
| 0017 | [READMEs follow the measurable rules of Simplified Technical English](0017-readmes-follow-the-measurable-rules-of-simplified-technical-english.md) | Accepted | |
| 0018 | [Every harness refuses the same calls, in its own mechanism](0018-every-harness-refuses-the-same-calls-in-its-own-mechanism.md) | Accepted | |
| 0019 | [Workers run in a sandbox behind an adapter](0019-workers-run-in-a-sandbox-behind-an-adapter.md) | Accepted | The remote backend is not built. |
| 0020 | [A stop that belongs to one ticket sets the ticket aside](0020-a-stop-that-belongs-to-one-ticket-sets-the-ticket-aside.md) | Accepted | Overrides parts of 0008 and 0010. |
| 0021 | [The default stack is Bun and TypeScript](0021-the-default-stack-is-bun-and-typescript.md) | Accepted | |
| 0022 | [Delivery is the project's own commands, run after the merge](0022-delivery-is-the-projects-own-commands-run-after-the-merge.md) | Accepted | |
| 0023 | [The tracker is a port with an adapter per kind](0023-the-tracker-is-a-port-with-an-adapter-per-kind.md) | Accepted | |
| 0024 | [The supervisor is a process and the manager is a session](0024-the-supervisor-is-a-process-and-the-manager-is-a-session.md) | Accepted | Record 0025 adds a third role to the two it names. |
| 0025 | [A lead proposes and the owner bets](0025-a-lead-proposes-and-the-owner-bets.md) | Accepted | Adds a third role to the two that 0024 names. |
| 0026 | [A linter and a dead-code check run inside check](0026-a-linter-and-a-dead-code-check-run-inside-check.md) | Accepted | |
| 0027 | [The engine verifies and merges after the worker exits](0027-the-engine-verifies-and-merges-after-the-worker-exits.md) | Accepted | Overrides the part of 0010 where the worker runs `verify` and `merge`. |

The shape of a record is in `plugins/forger/packs/architecture/files/adr.md`. `bun plugins/forger/bin/work.ts check decisions` checks them.
