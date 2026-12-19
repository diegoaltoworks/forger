# Engine source

The work-loop engine, one folder per domain, each with an `index.ts` as its
public interface. Other folders import a folder, not its files.

| Folder | Owns |
|---|---|
| [`cli/`](cli/README.md) | The entry point, the command registry and one file per command group; the composition root |
| [`loop/`](loop/README.md) | The engine's outer loop, one iteration, state, lock, events, outcome, prompt, claim, infra errors, status |
| [`backlog/`](backlog/README.md) | The Backlog interface and its GitHub and file adapters |
| [`tracker/`](tracker/README.md) | The Tracker port's GitHub adapter, and the tracker for a config's kind |
| [`catalogue/`](catalogue/README.md) | The failure catalogue's Open and Fixed tables, and the tracker facts that move a row between them |
| [`checks/`](checks/README.md) | The umbrella `check`, waivers, the CI summary, and one folder per check |
| [`intent/`](intent/README.md) | Classifying a planning request as product or creative |
| [`critique/`](critique/README.md) | Holding a visual change to the verbatim brief and filing ranked findings as tickets |
| [`replay/`](replay/README.md) | Turning a stored request set into issues filed in order with their blockers |
| [`ui/`](ui/README.md) | The ui pack's config, the capture matrix and the screenshot run |
| [`migrate/`](migrate/README.md) | Moving a repo from the legacy layout to `.forger/` |
| [`packs/`](packs/README.md) | Pack manifests, `setup`, skill slots |
| [`pipeline/`](pipeline/README.md) | The pipeline definition, the project overlay and the plan resolved for one ticket |
| [`hooks/`](hooks/README.md) | The harness hook's decision: what a worker or manager is refused, and the policy it reads |
| [`supervisor/`](supervisor/README.md) | Read-only facts, the manager's decisions, measures and retro records |
| [`config/`](config/README.md) | Loading `.forger/workloop.config.json` and its defaults, and the one place that names forger's folder |
| [`dependency-merge/`](dependency-merge/README.md) | The workflow that merges a dependency bot's pull request on green CI, generated for a project, and the facts the check reads |
| [`ports/`](ports/README.md) | The types the core is written against and the adapters implement: `CommandRunner`, `AgentRunner`, `Harness`, `AppServer`, `Screenshotter` |
| [`adapters/`](adapters/README.md) | Running a command, spawning the agent, serving and photographing an app |

## Sub-folders with their own README

| Folder | Owns |
|---|---|
| [`backlog/jira/`](backlog/jira/README.md) | A Jira Cloud project as the `Backlog` |
| [`checks/arch/`](checks/arch/README.md) | `check arch`: the dependency rule |
| [`checks/budgets/`](checks/budgets/README.md) | `check budgets`: any number a project's command prints, held by a ratchet |
| [`checks/commands/`](checks/commands/README.md) | `check commands`: a command file the harness reads from the repository that is missing, ignored by git or not tracked is a finding |
| [`checks/decisions/`](checks/decisions/README.md) | `check decisions`: a dependency or a layer-map change lands with an ADR in the same diff |
| [`checks/delivery/`](checks/delivery/README.md) | `check delivery`: validates `.forger/deliver.json`, the project's own commands to deploy, check and roll back a build after the merge |
| [`checks/docs/`](checks/docs/README.md) | `check docs`: the writing rules (ASCII punctuation, nothing personal, no hard-coded skills) and the docs pack's rules (links, images, diagrams, glossary terms) |
| [`checks/drafts/`](checks/drafts/README.md) | `check drafts <file>`: the drafted tickets a document holds under `## Drafted tickets`, in the shape the loop can file |
| [`checks/guards/`](checks/guards/README.md) | `check guards` stops a diff from loosening a guarantee: a lowered minimum, a raised maximum, a deleted guard or test file or an added skip |
| [`checks/hooks/`](checks/hooks/README.md) | `check hooks`: a missing or broken hook policy is a finding |
| [`checks/journeys/`](checks/journeys/README.md) | `check journeys`: the few things a person must be able to do, each run as the project's own command against a running build |
| [`checks/models/`](checks/models/README.md) | `check models`: each model the config can pick is in the form the harness takes |
| [`checks/safety/`](checks/safety/README.md) | `check safety`: an added secret, a stored-shape change with no test, or a failing dependency audit is a finding; no audit command is a gap |
| [`checks/spec/`](checks/spec/README.md) | `check spec`: the requirements an issue names are satisfied, and no MUST that was satisfied on the base is lost |
| [`checks/structure/`](checks/structure/README.md) | `check structure` keeps the shape of the source tree healthy and ratchets what it cannot fix at once |
| [`checks/testing/`](checks/testing/README.md) | `check tests` and `check coverage`: a fix lands with a test, a unit test stays off the network, and line coverage never drops below the baseline |
| [`checks/ui/`](checks/ui/README.md) | `check ui` finds a branch that changes UI files without updating their screenshots (`ui.evidence`), raw colour literals (`ui.tokens`) and drifted captures (`ui.baselines`) |
| [`cli/verify-note/`](cli/verify-note/README.md) | The verifier of a running `verify` reports one criterion's judgement here |
| [`loop/aside/`](loop/aside/README.md) | A worker's stop sets its ticket aside and the loop goes on (ADR 0020) |
| [`loop/ci-proof/`](loop/ci-proof/README.md) | Takes a criterion's verdict from the head's checks when `verify.ci_proves` lists its command |
| [`loop/copy-command/`](loop/copy-command/README.md) | Runs a pull request's own setup or gates in its copy, for `verify` |
| [`loop/delivery/`](loop/delivery/README.md) | After a merge, the engine runs the delivery pack's plan (ADR 0022): the project's deploy and check, then its rollback when a step fails |
| [`loop/deps/`](loop/deps/README.md) | Which version each direct dependency should move to, the tickets that move it there, and the bot pull requests they overtake |
| [`loop/open-pr/`](loop/open-pr/README.md) | The engine finishes a picked ticket's open green pull request itself |
| [`loop/phases/`](loop/phases/README.md) | Where a run's time goes: `build`, `checks`, `verify` and `merge`, on the engine's own clock |
| [`loop/split/`](loop/split/README.md) | Turns the parts a decline named (`decline --part`) into draft tickets |
| [`loop/ticket-size/`](loop/ticket-size/README.md) | What `check ticket` and the engine's pre-pick refusal can tell from a ticket's text and the tree before a worker is spent on it |
| [`loop/verify-diff/`](loop/verify-diff/README.md) | The diff the verifier reads |
| [`loop/verify-progress/`](loop/verify-progress/README.md) | The judgements of a `verify` attempt that has not given a verdict, so that the next attempt on the same head judges only the rest |
| [`supervisor/cycle/`](supervisor/cycle/README.md) | The cycle-time section of `report` |
| [`supervisor/process/`](supervisor/process/README.md) | The supervisor: when `supervise` runs a loop's tick, and what the tick decides |
| [`tracker/jira/`](tracker/jira/README.md) | The Jira text, the Jira call and the tracker port over them |
| [`tracker/jira/status/`](tracker/jira/status/README.md) | What the engine does to an issue's status, as decisions the adapter applies |

## The dependency rule

The layer is in the path, and `check arch` enforces it through
`.forger/architecture.json`:

- **core** - every folder except `cli/` and `adapters/`. It may import only the
  core.
- **adapters** - may import the core (the port types).
- **cli** - may import anything; it hands the real adapters to the core.
- Tests sit beside the code they test and may import any layer.

A core file may still read or write its own files (the state file, the lock,
a check reading the tree). Each folder's README says which. The core never
spawns a process itself. It receives a `CommandRunner` or a spawn from `cli/`.

## Engine development

How to build and test the engine itself.

The engine is a real, tested project under `plugins/forger/engine/`:

```
cd plugins/forger/engine
bun install
bun test          # unit tests for config merge, ticket selection, tiering,
                  # prompt building, merge verification, run outcomes, and
                  # stall detection
bun run typecheck # tsc --noEmit
```

The layout is the folder map above. `plugins/forger/bin/work.ts` is the stable entry the plugin commands call.

Forger runs its own packs. A change to a pack runs `bun plugins/forger/bin/work.ts setup --upgrade`
in this repository in the same PR, and resolves every conflict it reports by hand. A test fails
when the lock falls behind a pack's version or an `.upstream` file is left under `.forger/`.
