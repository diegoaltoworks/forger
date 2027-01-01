# Opinion packs

Forger holds opinions about how work is done. A pack is a named, versioned set of them, together with the files and checks that carry them. `setup` installs packs into a project, and the lock records what was installed.

## What a pack is

A pack is a directory under `plugins/forger/packs/<name>/`:

- `pack.json`, the manifest: `id`, `version`, `description`, `detect` (rules of the form `file:<path>`, `dir:<path>`, `dep:<name>`, `glob:<pattern>` or `table:<name>`), `files`, `opinions`, `checks` and `slots`.
- The files it installs, each mapped to a path in the project by the manifest.

An opinion has an id of the form `<pack>.<name>`, a one-line summary, a rung and, when its rung is `check`, the id of the check that enforces it. The manifest is validated when it is loaded; a bad manifest is an error that names the field, never a pack that quietly goes missing.

## The rungs

An opinion's rung is how strongly it holds, taken from the refinement ladder in [`05-refining-the-process.md`](05-refining-the-process.md): `note`, `rule`, `template`, `check`, `tool`. The ladder ends in a check or a tool because prose is a waypoint, not the destination ([ADR 0002](adr/0002-determinism-first.md)).

## Installing and the lock

```mermaid
flowchart LR
    M[pack.json] --> S[setup --packs]
    S --> F[files in the project]
    S --> L[forger.lock.json]
    L --> P[packs --json]
    L --> O[opinions --json]
```

Read it left to right: `setup` reads each chosen pack's manifest, writes its files where they are absent, and records the pack and the hash of each file it wrote in the lock. `packs` and `opinions` read the lock to say what is held.

`setup` never overwrites. A second run writes nothing, and the lock keeps the hash recorded when the file was installed, so a later upgrade can tell a file the project edited from one it did not. A file the project already had is kept and is not recorded, because forger did not install it.

## Commands

- `setup --packs base[,<name>...]` installs by pack; the default is `base` and `structure`. `setup --upgrade` installs a default pack the lock does not hold, names it in its output, and leaves a pack the install already has as it is, apart from the version update. Installing `structure` fills `.forger/structure.json` from the repository (a `next` dependency adds the `server-only` guard; workspaces add one boundary group per package, whose `may_import` follows the dependencies in its `package.json`, with a cycle printed as a finding; each folder over the folder limit is frozen and each folder whose every source file imports `server-only` gets a guard, both only when the baseline is written in the same run; `boundaries`, `server_guards` or `frozen` left empty is printed with the key that turns it on) and runs the baseline (`check structure --baseline`) when `.forger/structure-baseline.json` is missing, so the repository starts green. When `setup --upgrade` wrote a file or added a pack it then runs the checks and prints one `failing` line for each check that fails (`failing_checks` with `--json`), or says they pass, or says they could not run; an upgrade that changes nothing runs none. The exit code does not depend on them.
- `packs --json` lists the available packs and which are installed.
- `packs --detect --json` suggests packs not yet installed, each with the rules that matched. The facts come from one thin reader (files, directories, the root `package.json` dependencies and the table headers of the root `pyproject.toml`); a pack with no `detect` rules is never suggested, only listed. A `glob` rule matches a file name with `*` as a wildcard (the testing pack finds `*.test.ts` and `test_*.py`); a `table` rule matches a header such as `tool.pytest.ini_options`; the docs pack is detected by a `README.md` or a `docs` folder. `setup` offers the suggestions and the owner chooses.
- `opinions --json` lists every installed opinion with its pack, rung and enforcing check, or none.

## Checks and waivers

```mermaid
flowchart LR
    L[forger.lock.json] --> C[check]
    P[pack manifests] --> C
    C --> V[violations with opinion ids]
    W[waivers.json] --> M{match by id and path}
    V --> M
    M --> R[passed, failed, waived or unmeasured]
```

Read it left to right: `check` takes the checks that the locked packs declare, in lock order, runs each, and matches every violation against the waivers by opinion id and path glob. A check is `passed` with no violations, `waived` when every violation is covered, and `failed` otherwise; any failed check makes the exit code non-zero.

A check can also report a coverage gap: something it could not measure. A gap is neither a pass nor a failure, so a check with an open gap is `unmeasured`, never `passed`. The requirement's modality sets the severity: a MUST gap fails the check, a SHOULD gap warns, a MAY gap informs. A waiver matches a gap by opinion id and path like any finding, so a SHOULD is a waivable warning and a MUST stays failed until an approver signs a waiver. `check --json` lists gaps apart from violations, per check and as one flat list. The mapping is a pure function with table tests.

The import rules of `check arch` and `check structure` read JavaScript and TypeScript only. For each other source extension they meet in a layer (arch) or among the source files (structure), they report one SHOULD gap, "imports in <ext> files are not read", so a repository in another language reads `unmeasured`, never a pass. `setup` and `setup --upgrade` print which installed checks will report such a gap, with the extensions.

`.forger/waivers.json` is how a project switches an opinion off in the open. Each entry names the opinion, a path glob, a reason and who approved it; an entry missing the reason or the approver is an error, not a waiver. A waiver that matches no violation is reported as stale, so it gets deleted once it is no longer needed.

- `check --json` runs everything and reports per check, plus the stale waivers. `/forger:retro` reads it for the waiver list.
- `check docs` runs the docs check alone, with `.forger/waivers.json` applied as the full `check` applies it: the writing rules always, and, when the `docs` pack is installed, the content rules below.
- `base.nothing-personal` reports every email address except one under a host reserved for documentation and testing (RFC 2606, RFC 6761): `example.com`, `example.net`, `example.org` and their subdomains, and any host under `.test`, `.example`, `.invalid` or `.localhost`. There is no switch for this; a project that wants those addresses reported lists the domains in its denylist.
- `setup` appends `check` to the gates as `bun "${FORGER_PLUGIN_ROOT:-$HOME/.forger/engine/plugins/forger}/bin/work.ts" check`. The committed line holds no machine path: the engine exports `FORGER_PLUGIN_ROOT`, the root of the plugin it runs from, to the worker that runs the gates, and any other session runs the installed engine, so the same gates work on any machine. `setup --upgrade` rewrites an older absolute or bare-variable check command to this form.

## The base pack

Files: [`plugins/forger/packs/base/`](../plugins/forger/packs/base/files/process.md). Every project gets this pack: `/forger:setup` always includes it. If you give `setup --packs` your own list, name `base` in it. It installs the process doc, the backlog file, the hook rules and the templates for a ticket, a pull request, a report, a retro and more. The templates include the [writing guide](../plugins/forger/packs/base/files/writing.md).

| Opinion | What the check holds |
|---|---|
| `base.ascii-punctuation` | prose, code and commits use ASCII punctuation |
| `base.nothing-personal` | docs and code carry no email address, home path or term on the project's denylist |
| `base.no-hard-coded-skills` | a shipped instruction reaches a skill only through a skill slot |
| `base.model-agnostic` | prose names roles, not models or vendors |
| `base.merge-through-tool` | a command merges only through the merge tool |
| `base.worker-hooks` | the harness hook refuses what a worker must not do, such as a hand merge or a force push |
| `base.worker-commands` | the command files a worker reads are present and tracked by git |
| `base.worker-models` | every model the config can pick is in the form the harness takes |
| `base.guards-hold` | a diff does not loosen a guard or skip a test unless the ticket's Decisions name the file |
| `base.tracker-ready` | on a Jira tracker the credentials, the project and the statuses are good |

The other opinions are kept by judgement. A decision lands as a tested command. Comments say why. Durable docs carry no counts or dates. One ticket makes one pull request. The gates are green and hooks are never bypassed. `opinions --json` lists them all.

## The docs pack

Files: [`plugins/forger/packs/docs/`](../plugins/forger/packs/docs/files/docs.md). The pack holds the docs habits: Markdown in the repository, a diagram and a reading sentence for every concept, a page that shows each feature, decisions as ADRs. `check docs` enforces these opinions, each under its own id so a waiver can target one:

| Opinion | What the check flags |
|---|---|
| `docs.links-resolve` | a relative link or `#anchor` that points at no file or heading |
| `docs.images-resolve` | an image link that points at no file in the repository |
| `docs.diagrams-parse` | a mermaid block with an unknown type, unbalanced brackets or quotes, an arrow with a missing end, or an unclosed subgraph |
| `docs.glossary-terms` | a word from a glossary `_Avoid_:` list, used in prose |
| `docs.examples-run` | a fenced block marked `sh run` that exits non-zero, runs past the time limit, or prints other than the `output` block that follows it |
| `docs.catalogue-status` | a failure catalogue that is not an Open table and a Fixed table, an Open row that links no open issue, a row the tracker disagrees with, or a per-entry section |
| `docs.roadmap-issues` | a roadmap item, a list item under a numbered section, that links no issue, or whose linked issues are all closed |
| `docs.commands-exist` | an engine command a page names in backticks after `forger` or `work.ts` that the help text does not list, or a flag after it that the help of that command does not list; decision records, plans and changelogs are not read |
| `docs.config-keys` | a key of the config type with no row in the table of `docs/reference/configuration.md`, or a row for a key the config type lacks |
| `docs.pack-opinions-listed` | a check opinion of a pack with no row in that pack's table on this page; a pack with no section here is not read |
| `docs.command-rows` | a command file under `plugins/forger/commands/` whose `/forger:<name>` heads no row of `docs/reference/commands.md` |
| `docs.skills-named` | a skill folder under `plugins/forger/skills/` that `docs/reference/skill-slots.md` does not name |
| `docs.readme-purpose-first` | a README whose first paragraph after the H1 is missing or longer than two sentences |
| `docs.readme-short-sentences` | a README step over 20 words, a sentence over 25, or a paragraph over 6 sentences |
| `docs.readme-active-voice` | a passive construction in a README; a warning on stderr, never a failure |
| `docs.readme-no-transient` | a count of things, a date, "currently", "recently", "new" or a version number in README prose; in a numbered or reference page, a count word before a noun of a list ("three layers") and a status of the work such as "not yet proven" |
| `docs.no-repeated-paragraphs` | a paragraph of 20 words or more that two pages under `docs/` share word for word |

To mark an example that runs, give its fence the info string `sh run`. `check docs` runs it from the repository root with `sh`, ends it after a time limit, and fails on a non-zero exit, with the exit code. When the next fenced block has the info string `output`, the example must print that text, ignoring trailing spaces; the finding shows the first line that differs. An unmarked block is never run. Marking is by choice, and a marked example must only read: never mark a command that writes, deletes, changes state or reaches another machine, because `check docs` runs it on every check, on every machine that runs it. A marked example looks like this, and the page you are reading is checked by it:

```sh run
grep -c docs.examples-run plugins/forger/packs/docs/pack.json
```

```output
1
```

Read the table as a list of ways docs rot quietly. Code spans and fences are never prose, so quoting an avoided word in backticks is fine. A word that is only wrong in one sense carries a parenthetical in the glossary, such as `user (when meaning the owner)`, and is not enforced because a pattern cannot tell the senses apart. The README rules are the measurable part of ASD-STE100 Simplified Technical English (ADR 0017). Code, tables and quotes are skipped, and READMEs under `node_modules` and `fixtures` are not checked. Diagram parsing is structural rather than a full mermaid parse: it needs no browser or extra dependency and covers the mistakes that break a render, but it does not validate the grammar of every diagram type.

## The architecture pack

Files: [`plugins/forger/packs/architecture/`](../plugins/forger/packs/architecture/files/architecture.md), with the layer map sample and the ADR template. The pack holds the architecture forger is built on: pure decisions with I/O at the edges, every external system behind a port, parse at the boundary, fail loud, one source of truth per fact, and deep modules. Forger installs the pack on itself and marks its pure modules as the core layer. The checks are [`check arch` and `check decisions`](reference/commands.md#check-arch-and-check-decisions).

| Opinion | Check | What fails |
|---|---|---|
| `architecture.dependency-rule` | `check arch` | an import that crosses an edge the layer map forbids |
| `architecture.module-readme` | `check arch` | a folder declared as a unit in `.forger/architecture.json` with no `README.md` |
| `architecture.public-entry` | `check arch` | an import from outside a unit that reaches an internal file instead of its entry file |
| `architecture.decisions-recorded` | `check decisions` | a new dependency or a change to the layer map with no ADR under `docs/adr/` in the same diff |
| `architecture.decision-numbers-unique` | `check decisions` | two files under `docs/adr/` that start with the same number |

```mermaid
flowchart LR
    M[.forger/architecture.json] --> G[layer map]
    F[tracked source files] --> X[import extractor]
    X --> E[imports with line numbers]
    G --> K{edge allowed?}
    E --> K
    K -->|no| V[finding: architecture.dependency-rule]
    K -->|yes| O[nothing reported]
```

Read it left to right: the layer map names layers as path globs and says which layer may import which; the extractor lists each file's imports; any import whose edge the map forbids becomes a finding on the importing line. A layer may always import itself, and files outside every layer, packages and builtins are not constrained. Static, type-only, dynamic, `require` and re-export imports all count. Another language is another entry behind the import-extractor interface. The pack ships an ADR template with context, decision, consequences and status; an accepted ADR is superseded by a new one, never edited. The decision to use packs is [ADR 0003](adr/0003-opinion-packs.md).

## The structure pack

Files: [`plugins/forger/packs/structure/`](../plugins/forger/packs/structure/files/structure.md). The pack keeps the shape of the source tree, and `check structure` enforces it from `.forger/structure.json` (see [the check](reference/commands.md#check-structure)). [Structure decays between tickets](09-structure.md) says why the pack exists.

| Opinion | What fails |
|---|---|
| `structure.folder-size` | a folder with more source files at its top level than `folder_limit` |
| `structure.prefix-cluster` | files in one folder that share a first word, `prefix_cluster` or more of them |
| `structure.name-repeats-folder` | a file name that starts with the name of its folder |
| `structure.frozen-folder` | a new top-level file in a folder listed as frozen |
| `structure.shim` | a file that only re-exports from another file and is not an entry file |
| `structure.baseline-ratchet` | a baseline that grows, with no decision of the owner naming the file |
| `structure.file-length` | a file over its length indicator; a warning, never a failure |
| `structure.boundary` | an import across groups that the importing group's `may_import` does not allow |
| `structure.server-guard` | server-only code without its guard |
| `structure.client-imports-server` | a file marked by `client_markers` that imports a file a server guard matches |
| `structure.cycle` | a cycle of imports |
| `structure.import-rules` | a source file whose imports the check cannot read; a gap, not a failure |

A baseline records what a repository already has, so it warns and only new findings fail. A branch that grows it fails unless the ticket's Decisions name the file. Each rule is waivable by path in `.forger/waivers.json`.

## The safety pack

Files: [`plugins/forger/packs/safety/`](../plugins/forger/packs/safety/files/safety.md), with the `safety.json` sample and the access review. The pack holds principle 9 (data in production is sacred) and the never-commit-a-secret rule. `check safety` enforces these opinions ([the check](reference/commands.md#check-safety)):

| Opinion | What the check flags |
|---|---|
| `safety.secrets` | an added line, in the diff or an untracked file, that matches a known credential pattern, or an added `.env` file |
| `safety.data-forward` | a diff that touches `migration_paths` without adding or changing a test under `data_test_paths` |
| `safety.dependency-audit` | the project's `audit_command` exits non-zero or cannot start; with none configured the check reads `unmeasured` (a MAY gap) |
| `safety.lockfile-change` | a lockfile changes with no `dependencies` label on the ticket and no `Lockfile:` line in the pull request body; a warning unless `lockfile_change` is `fail` |
| `safety.dependency-merge` | a dependency bot is configured and `.github/workflows/dependency-merge.yml` is missing, or it does not wait for a workflow that runs on pull requests |
| `safety.threat-note` | a diff that touches a `sensitive_paths` glob while the pull request body has no `## Threat note` section, an empty one, or an item with nothing done about it |

`.forger/safety.json` holds the two path lists, the optional `sensitive_paths`, the optional `lockfile_change` (`warn` by default, or `fail`) and the optional `audit_command`, the project's own audit, whose flags choose the severity it fails at. Frozen lockfiles in the gates and destructive commands listed in the process gotchas are rules kept by judgement.

## The journeys pack

Files: [`plugins/forger/packs/journeys/`](../plugins/forger/packs/journeys/files/journeys.md). The pack is opt-in (nothing detects it). Units and screens can pass while the app cannot do what it is for, so `.forger/journeys.json` names the few things a person must be able to do, each as `{name, command, paths}`: `command` exercises the journey against a running build and exits non-zero when it fails, and `paths` are the globs of the code it runs through. An optional `start` brings the app up for the whole run, and `ready` exits 0 once it is up (polled for up to `ready_seconds`). [`check journeys`](reference/commands.md#check-journeys) enforces three opinions:

| Opinion | What the check flags |
|---|---|
| `journeys.named` | no journey is named; a gap, so the check reads `unmeasured`, never a pass |
| `journeys.pass` | a journey's command exits non-zero or cannot start, or the app cannot start or is not ready; the finding names the journey and the end of its output |
| `journeys.timed` | a journey took more than `time_tolerance` (a share of its recorded time, one half by default) longer than its record in `.forger/journeys-baseline.json` at each of three measurements; the finding gives each time and the record. A journey over its time is measured again at most twice, so its command must be safe to run again. A journey with no recorded time is a gap that says how to record it |

The app is stopped afterwards even when a journey fails. The baseline is a guard file, so `check guards` fails a diff that raises a recorded time. An entry missing its name, command or paths is a config error that names the entry. `facts --guards <path>...` lists the journeys whose paths match, so the planner names them under Guards.

## The ci pack

Files: [`plugins/forger/packs/ci/`](../plugins/forger/packs/ci/files/ci.md). The pack holds the CI faults that a command can decide. A repository with `.github/workflows` or `.circleci` is offered it. [`check ci`](reference/commands.md#check-ci) enforces the first four opinions.

| Opinion | What it holds |
|---|---|
| `ci.one-runtime-version` | the version file, the workflows, the install scripts and the images name the same runtime version, and none uses a floating tag |
| `ci.cache-refreshes` | a cache key changes with more than the lockfile, or has a restore prefix |
| `ci.tested-once` | the merge push into an integration branch reuses the pull request result and does not run the job again |
| `ci.suite-once` | on one event, one job calls each test, lint or typecheck package script |
| `ci.one-provider` | one provider runs the pull request checks (a rule, kept by judgement) |
| `ci.no-cut-checks` | no required check is weakened or removed to save money (a rule) |

`setup` writes no baseline for this pack, so a finding warns until `check ci --baseline` records today's. The check reads GitHub workflows only. An integration branch is the `base_branch`, `main`, `master` or `develop`. The check sees a reused result only when a job looks it up and an `if` reads the answer; waive a reuse that a script hides. A project whose provider it cannot read gets the rules and a gap.

## The delivery pack

Files: [`plugins/forger/packs/delivery/`](../plugins/forger/packs/delivery/files/delivery.md), with the `deliver.json` sample and a worked smoke check. The pack is opt-in (nothing detects it). A merge says the code is green, not that the delivered build works, so `.forger/deliver.json` names the project's own commands: a required `check` that exits 0 when the delivered build works, an optional `deploy` and an optional `rollback`, and `timeout_seconds`, an object keyed by step of positive numbers. Forger holds no deploy logic and no credentials, and nothing here runs before the merge (ADR 0022). [`check delivery`](reference/commands.md#check-delivery) validates the file and runs none of the commands.

| Opinion | What the check flags |
|---|---|
| `delivery.checked-after-merge` | the file has no `check` command, a command that is not a non-empty string, or a timeout that is not a positive number |

`delivery.project-commands` is a rule kept by judgement: the commands are the project's own. The pack installs a placeholder `check`, and a file that still holds it is not configured rather than failed: `setup` says the check has to be written, `check delivery` reports a gap, and after a merge the engine runs no command, records no delivery event, files no ticket and logs a warning that names the file. A delivery plans as deploy then check; for a failed step the plan names the rollback when one is configured, else nothing follows.

## The testing pack

Files: [`plugins/forger/packs/testing/`](../plugins/forger/packs/testing/files/testing.md), with the `testing.json` and `budgets.json` samples. The pack holds the testing habits the engine itself relies on. Four opinions are enforced ([`check tests`, `coverage` and `budgets`](reference/commands.md#check-tests-coverage-and-budgets)):

| Opinion | Check | What it flags |
|---|---|---|
| `testing.fix-with-test` | `check tests` | a branch with a `fix:` commit that adds or changes no file matching `test_paths` |
| `testing.no-network` | `check tests` | a unit test file that imports a library named in `network_modules`; files under `integration_paths` are exempt |
| `testing.coverage-ratchet` | `check coverage` | line or function coverage below the generated baseline, no baseline yet, or a file below `coverage_floor` |
| `testing.budget-ratchet` | `check budgets` | a number printed by a budget command worse than its recorded one, output that is not a number, or a failing command; a budget with no recorded number is a gap; in a budget set, a member or total worse than recorded, or a member with no measurement |

The globs and library list live in `.forger/testing.json`, with the lcov report the project's test command writes (`coverage_report`, one path, or a list when more than one package writes a report) and the path of the baseline. The baseline is a generated file holding line and function coverage, so the numbers live only there and a deliberate drop is a recorded waiver. Only files inside the repository count; branch coverage is not measured, because the lcov report carries none. `testing.json` may also carry `coverage_floor` (`{"lines", "functions"}` percentages every counted file must reach, named when it does not) and `coverage_exclude` (a list of `{path, reason}`; no reason is an error, and the excluded files are listed on every run). `check coverage --uncovered PATH` prints the uncovered lines plus uncalled functions under PATH, and `check coverage --files` lists each file below full coverage. This repository sets a floor: [`.forger/testing.json`](../.forger/testing.json) holds it, names the reports it judges and lists any excluded file with its reason. An entry file that no test loads holds only its call. Run the gates with the Bun version that CI names or a later one: an older Bun reports lines as not run that no test can reach. `.forger/budgets.json` lists `{name, command, direction}` for any other number a project wants held (`direction` is `down` when smaller is better, `up` otherwise). A budget with `members` is a set that holds one number per member and their total, for a cost that grows one entry point at a time, such as database round trips per server entry point, requests per screen load or bytes per route. The sample's list is empty, and its `example_set` shows the shape of a set. The budget baseline is a guard file, so `check guards` fails a diff that loosens it. The other opinions (tables for the pure core, fixtures for adapters, tests named for behaviour, and `testing.guard-finds-its-cases`: a regression guard scans the source for the pattern instead of naming today's files, and is shown failing before the fix) are rules kept by judgement. Setup, detection and this pack's coverage advice are tested against the sample projects in `test/fixtures/`, which CI runs through `setup`, the gates and `check` (see its README).

## The ui pack

Files: [`plugins/forger/packs/ui/`](../plugins/forger/packs/ui/files/ui.md), with the `ui.json` sample, the example page and `wireframe.css`. The pack makes a UI change reviewable by showing it. Evidence, colour tokens and accessibility are enforced; the rest are templates and rules. How the captures, baselines and the audit run is under [`check ui` and `check a11y`](reference/commands.md#check-ui-and-check-a11y).

| Opinion | Rung | What it asks |
|---|---|---|
| `ui.evidence` | check (`check ui`) | a branch that changes a file matching `paths` also adds or updates a file under `docs/screenshots/` |
| `ui.tokens` | check (`check ui`) | files under `paths` hold no raw colour literal (hex, `rgb()`, `hsl()`) outside the files named by `tokens`; comments are ignored |
| `ui.baselines` | check (`check ui`) | a capture the owner approved with `ui approve` stays within the configured tolerance of its baseline; a difference fails and writes a side-by-side diff image next to the capture |
| `ui.direction` | check (`check ui`) | with `direction` set in `ui.json`, the colours of the design direction file match the tokens of the same name, and its declared text pairs meet WCAG AA contrast |
| `ui.narrowest-viewport` | check (`check ui`) | the capture matrix includes the narrowest supported width; a warning when no viewport in `ui.json` is 360 px wide or less |
| `ui.screenshots-branch` | check (`check ui`) | with `screenshots_branch` set in `ui.json`, a PR body that links images on that branch counts as evidence, as well as files under `docs/screenshots/` |
| `ui.assertions` | tool (`check ui --states`, `screenshot`) | a named state declares assertions (console errors, blank, in viewport, shown, hidden, dominant hue, text that fits at 100% and 200% text); a failure names the state, viewport, theme and assertion |
| `ui.a11y` | check (`check a11y`) | axe-core runs on every route at every viewport and theme; serious and critical violations fail, and an audit that cannot run is a gap |
| `ui.a11y-undecided` | check (`check a11y`) | a serious or critical result axe-core could not decide is a warning that names the elements, until a waiver records the answer |
| `ui.reduced-motion` | check (`check a11y`) | with reduced motion set, an animation that never ends is a warning that names the element; a canvas cannot be read |
| `ui.keyboard` | check (`check a11y`) | a Tab walk of every route at every viewport finds no focus trap, no control the Tab key never reaches and no focused element without a visible change; a walk that cannot run is a gap |
| `ui.contrast`, `ui.responsive` | rule | text contrast meets WCAG AA, layouts hold at phone width |
| `ui.wireframe` | template | a ticket that changes a screen gets a wireframe under `docs/design/<ticket>/` first, and the build ticket waits for the owner to approve it |
| `ui.screenshots-in-pr` | template | the PR body's Screenshots section links the updated files at the head commit |
| `ui.captures-in-pr` | template | interactive or animated work is recorded by `screenshot --capture <name>` and the PR body's Captures section links the updated videos at the head commit |
| `ui.named-states` | template | a state that is not its own route is declared under `states` in `.forger/ui.json` (route plus steps) and `screenshot` captures it by name |
| `ui.states` | template | the ticket's UI states section says what the screen shows when empty, loading, failed and full |

`.forger/ui.json` holds `paths`, the `start` command that serves the app, its `url`, the `routes`, the `viewports` (a phone and a desktop by default) and the `themes` (light and dark). The pack adds the `design` skill slot: its built-in step is a static grey-box wireframe in `docs/design/<ticket>/index.html` linking the shipped `wireframe.css`, captured by `screenshot --wireframe <ticket>`, which serves `docs/design/` itself and writes the images beside the page. Wireframes are for screens and diagrams for processes (the docs pack). Approving and re-approving are the owner's action (`approval ui_approve`). Feature docs can embed the images, so they stay current with each UI change.

### Tap targets

`check a11y` includes the tap target rule of WCAG 2.2. A target smaller than 24 by 24 CSS px, without enough space around it, fails `ui.a11y`.

### The wireframe audit

`screenshot --wireframe <ticket>` captures the frame and then runs the `check a11y` audit on it. Use it before you show a frame to the owner. A blocking finding exits 1, and the command still writes the images. Without `axe-core` it says that it did not audit the frame.

### Start a direction file

The design direction file holds the colours, the type and the reasons for them. It is optional. When the owner picks a look, `/forger:plan` writes it. To start one by hand:

1. Write `DESIGN.md` at the root of the repository, in the [DESIGN.md format](https://github.com/google-labs-code/design.md).
2. Use the same names and values as your colour tokens.
3. Add `"direction": "DESIGN.md"` to `.forger/ui.json`.
4. Run `forger check ui`.

The [`ui` opinions](../plugins/forger/packs/ui/files/ui.md#the-design-direction-is-written-down-check-uidirection) show an example and say what `ui.direction` fails.

### The design review

A diff does not show how a screen looks. When a ticket changes a screen, the worker runs the `design_review` slot before the merge. A change touches a screen when the ticket is labelled `ui`, or a file it names or changes matches `paths` in `ui.json`. The step reads the changed captures, the approved frame and the direction file. Its findings go to the worker and are never a verdict. [Design skills](skills/design-skills.md) shows how to map a skill to it.

## The creative pack

Files: [`plugins/forger/packs/creative/`](../plugins/forger/packs/creative/files/creative.md), with the ticket template and an example style frame. The pack is for games, demos, animation and canvas-heavy projects, installed beside `ui`. The `ui` pack's grey wireframe carries no colour to argue about, so an owner approves a layout and never a look, and a tokens rule plus a test of pixel counts can lock a drab palette in. It is detected from a canvas, game-engine or animation dependency; `plan` also recommends it when `intent` classifies the request as creative. Its opinions are templates and rules; none has a mechanical check:

| Opinion | Rung | What it holds |
|---|---|---|
| `creative.style-frame` | template | a ticket that changes how a screen looks gets one finished frame in the real palette under `docs/design/<ticket>/`, rendered by `screenshot --wireframe` and approved by the owner before screens are built on it |
| `creative.brief-fit`, `creative.juice`, `creative.glanceable` | template | the ticket says how it serves the verbatim brief, the visual, motion and sound feedback for each player action or event, and what a viewer must understand within a few seconds, with a time-to-first-interaction budget |
| `creative.palette-tokens`, `creative.no-style-locking-tests` | rule | colours come from tokens and a palette is a set of tokens; review flags a test that locks a style choice instead of a behaviour |
| `creative.original` | rule | nothing from an existing work is reproduced |

The pack installs `.forger/templates/ticket-creative.md` (the base ticket with the brief-fit, juice and readable-at-a-glance sections), an example style frame under `docs/design/style-frame/` and the opinions doc, never overwriting. It adds no skill slot of its own: the `design` slot gains a second built-in step through the shipped `creative` flavour (`setup --flavour creative`), which resolves `design` to forger's style-frame skill; every other flavour keeps the grey wireframe. With the `ui` pack installed, `check ui` already fails raw colour literals outside the token files.

## The spec pack

Files: [`plugins/forger/packs/spec/`](../plugins/forger/packs/spec/files/spec.md). The pack keeps requirements checked after merge ([ADR 0007](adr/0007-spec-pack-requirements-that-stay-checked.md)). The spec holds the current state and the issue is the unit of change: a ticket carries a `Satisfies:` line naming requirement IDs, and the spec never names an issue. [`check spec`](reference/commands.md#check-spec) joins the IDs the branch's issue names (`feat/issue-<n>`), the requirement report and the base branch's report, and decides purely from them. A ticket's acceptance criterion can also be bound to a requirement by writing `[spec:ID]` in its text: when the head's report shows that requirement satisfied, `verify` records the criterion `met` with the spec check as evidence and leaves it out of what the verifier judges ([ADR 0010](adr/0010-an-independent-verifier-checks-acceptance-before-merge.md)).

```mermaid
flowchart LR
    I[issue Satisfies line] --> D{decide}
    H[head report] --> D
    B[base report] --> D
    P[spec provider port] --> H
    P --> B
    D --> V[violations]
    D --> G[gaps by modality]
```

Read it left to right: a provider behind a port yields the head and base reports in one normalized shape, and the pure decision turns them with the named IDs into violations and gaps. Any provider yields the same shape, so the check does not care which tool read the spec.

| Opinion | Rung | What the check does |
|---|---|---|
| `spec.ticket-names-requirements` | check | flags an issue with no `Satisfies:` line; an unreadable issue is a gap |
| `spec.named-requirements-satisfied` | check | an unsatisfied named MUST is a violation; an unsatisfied SHOULD warns and a MAY informs; an unknown or missing named ID is a gap at its modality |
| `spec.must-never-regresses` | check | a MUST satisfied on the base and not satisfied now is a violation, named or not |
| `spec.validator-not-requirement` | rule | a failing validator never loosens a requirement; it changes only through intake |
