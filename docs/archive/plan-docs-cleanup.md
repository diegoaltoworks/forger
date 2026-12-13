# Plan: cleaning up the long docs

The outcome of the spike [#726](https://github.com/diegoaltoworks/forger/issues/726). It audits the long pages under `docs/` against each other and against the code, and proposes the clean-up. It changes no other page and files no ticket.

## Goal

The long pages grew one ticket at a time. The owner finds them verbose, suspects parts are out of date and expects that pages contradict each other. This plan reads them together, names the faults with their evidence, gives each page a verdict and orders the work so that no page is cut before the contradictions it holds are known.

## How it was done

- Every page in the verdict list was read in full, in one pass, before any verdict was written.
- The code is the fact. Where a page and the code disagree the page is the fault, and no decision record says the code is wrong in any case below.
- Commands a page names were compared with `forger --help`. Flags were compared with the same text. Config keys were compared with the config type in `plugins/forger/engine/src/config/config.ts`. Paths in backticks were compared with the tree. Role, status and label names were compared with `GLOSSARY.md` and the code.
- The pipeline sample on the pipeline page was compared with the output of `pipeline --mermaid`. The shipped skills were compared with `plugins/forger/skills/`. The roadmap's issues were read from the tracker.
- The approval table was compared with the action names in `plugins/forger/engine/src/supervisor/supervisor.ts`: each name exists. The roles' columns were not compared cell by cell.
- Limits of the audit: the `docs/plan-*.md` pages were read for their opening sections and their state, not in full, and are judged only in the plan-documents section. The sample outputs on the worked-example page were not run against a real loop, apart from the one command named under Contradictions. A page's prose claim that no command or file can show (for example why a rule exists) was not tested.

## Verdicts

The verdict is one of keep, cut down, merge into another page or remove.

### The numbered set

| Page | For | Earns its place | Verdict |
|---|---|---|---|
| `docs/01-principles.md` | anyone deciding whether forger fits; every worker | Yes: short, each principle is cited elsewhere. The flowchart repeats the prose beside it but is the one picture of the idea | keep |
| `docs/02-the-loop.md` | the owner and the manager first; contributors for the engine parts | The roles, files, lifecycle, statuses and iteration decision do. The hook layer, the verifier's rules, the verify loop, worktrees, parallelism and the state lease are engine reference that other pages also state | cut down |
| `docs/03-tickets.md` | the manager and the planner; workers when a criterion is refused | Yes: it is the only home of the ticket's shape. One label row is wrong (see Contradictions) | keep |
| `docs/04-supervising.md` | the manager session; the owner who wants the approval table | The supervisor, the layers of a session and the approval table do. The command digest, critique, triage and the checkout rule duplicate other pages | cut down |
| `docs/05-refining-the-process.md` | the manager and anyone refining a project's process | The signals, the ladder, the two loops, the steps, hygiene, the way down and the cadence do. The measure paragraphs are command reference | cut down |
| `docs/06-failure-catalogue.md` | contributors; the retro | Yes, and tracker-synced by `catalogue --update` | keep |
| `docs/07-roadmap.md` | the owner | Yes, short and checked by `docs.roadmap-issues`; one item is finished work | keep |
| `docs/08-opinion-packs.md` | a project choosing packs; contributors | The pack model, the rungs, the lock, checks and waivers do. The per-pack sections carry paragraphs of command detail that belong beside each pack | cut down |
| `docs/09-structure.md` | a project meeting `check structure` | Yes: it says why the pack exists. The title and the file name differ | keep |

### The entry pages

| Page | For | Earns its place | Verdict |
|---|---|---|---|
| `docs/getting-started.md` | a first-time owner | The one path does. The three non-default harness blocks are the same text three times, and all four install blocks repeat `reference/install.md` | cut down |
| `docs/worked-example.md` | a reader who wants to see one ticket go through | Yes. Its samples are hand-written and one command is wrong (see Contradictions) | keep |
| `docs/using-forger-directly.md` | someone looking at a loop without a session | Yes: it covers every command in the help text, grouped by who runs it | keep |
| `docs/run-sandboxed.md` | an owner who wants workers in containers | Yes, and its commands match the help text. It repeats the docker section of the adapters page in brief | keep |
| `docs/product.md` | the planner | Yes, a template instance of the product brief | keep |

### The reference pages

| Page | For | Earns its place | Verdict |
|---|---|---|---|
| `docs/reference/README.md` | a reader of the reference | An index, short | keep |
| `docs/reference/adapters.md` | an owner choosing a harness, a contributor adding one | Yes. The page is titled Adapters twice | keep |
| `docs/reference/commands.md` | everyone | Yes. The `deps` and `check` rows are paragraphs inside table cells | cut down |
| `docs/reference/configuration.md` | an owner editing the config | Yes, but it omits keys the code has (see Out-of-date claims) | keep |
| `docs/reference/engine-development.md` | a contributor | Short, and it holds the one rule about pack upgrades. Its heading repeats the title | merge into `docs/reference/engine.md` |
| `docs/reference/engine.md` | a contributor | Yes, and it is where the engine parts of `02-the-loop.md` should land | keep |
| `docs/reference/install.md` | an owner installing and updating | Yes, as the one home of the install detail | keep |
| `docs/reference/pipeline.md` | a contributor, a project overlaying the pipeline | Yes. The sample flowchart has drifted (see Out-of-date claims) | keep |
| `docs/reference/release.md` | the owner who releases | Yes | keep |
| `docs/reference/safety.md` | an owner judging what a worker can do | Yes, and the hook layer of `02-the-loop.md` belongs here | keep |
| `docs/reference/skill-slots.md` | a project mapping skills | Yes | keep |
| `docs/reference/tracker.md` | a contributor, a project using Jira | Yes. The port half is contributor detail and the two kinds are owner detail | keep |

### The skills pages

| Page | For | Earns its place | Verdict |
|---|---|---|---|
| `docs/skills/README.md` | a project using a skill collection | Yes: the one table of what each collection fills | keep |
| `docs/skills/agent-skills.md`, `docs/skills/mattpocock-skills.md`, `docs/skills/pstack.md` | a project using that collection | Yes, each is short and names its mapping | keep |

## Contradictions

Each is a pair. Both sides were read, and the code agrees with the side named.

1. **The label for work only a person can do.**
   - `docs/03-tickets.md`, "Labels": `ready-for-human` means only a person can do it.
   - `docs/02-the-loop.md`, "Ticket statuses", and `docs/reference/tracker.md`, "Tracker: GitHub Issues": the label is `needs-human`, which carries the `needs_human` status.
   - The code agrees with the second. Nothing outside `03-tickets.md` names `ready-for-human`, and the engine sets and reads `needs-human`. The same table says `needs-triage` is "a spike's output"; the code says it marks a follow-up nobody has decided to build (`plugins/forger/engine/src/supervisor/waiting.ts`).
2. **Which slots ship as skill files.**
   - `docs/02-the-loop.md`, "Skill slots in the loop": "For `test_first`, `review` and `diagnose` that step is a skill file forger ships".
   - `docs/reference/skill-slots.md`, "Bring your own skills": `test_first`, `review`, `diagnose`, `triage`, `prototype` and `critique` ship as full skills.
   - `plugins/forger/skills/` holds those and also `risk` and `style-frame`, and `pipeline --mermaid` prints `risk: SKILL.md`. Both pages are wrong, in different ways, and the second is closer.
3. **Which commands a person types.**
   - `docs/reference/commands.md`, "Command surface": commands without the `-auto-` infix are human entry points that carry `disable-model-invocation`.
   - The same page's tables put `/forger:retro` under "Machine-internal".
   - `plugins/forger/commands/retro.md` carries `disable-model-invocation: true`, as do `critique.md` and `verify.md`. The rule is right and the table is wrong. `docs/05-refining-the-process.md` also has the manager run `/forger:retro` by hand.
4. **How to read a plan.**
   - `docs/worked-example.md`, section 3, runs `pipeline --ticket 3` and shows a stage list headed `stages`.
   - `forger --help` takes `pipeline [--issue N]`. Run with `--ticket 3`, the command ignores the flag and prints the resolution for a ticket with no labels, in the form `<stage> (<command>) -> gate: <gate>` with each slot beneath it. The sample's shape is not what is printed.
5. **Statuses of a ticket.**
   - `docs/02-the-loop.md`, "Ticket statuses": four statuses and `closed`, and `closed` only with the GitHub tracker.
   - `docs/reference/tracker.md`, "Tracker: GitHub Issues": the table adds `merged_open`.
   - The code sets `merged_open` (`plugins/forger/engine/src/backlog/github-backlog.ts`). The first page is the one to extend.

### Suspicions

Each needs a reader or more reading before it counts as a fault.

- `docs/05-refining-the-process.md` names `.forger/prices.json` (cost per ticket, with `cache_read` and `cache_write`) and `docs/reference/configuration.md` names `model_prices` (spend limit, with `cached_input`). The code has both. They may be two tables a reader takes for one, and neither page names the other.
- `docs/04-supervising.md` says `report` lists every Proposed decision record under waiting on the owner. Several shipped decisions carry the status Proposed. Whether the report lists them for good is a question for the owner, and the records themselves are not judged here.
- `docs/reference/tracker.md` states how many reads are GraphQL queries. That is a count of code and was not compared.
- The hand-written outputs in `docs/worked-example.md` (`status`, `backlog`, `facts`, `verify`, `report`, `desk`) were not run. The `pipeline` one differs, so the others may.
- `docs/02-the-loop.md` gives the work order a path under a folder `.forger` holds, and `docs/getting-started.md` never mentions it. The worker's command file reads the Markdown files of that folder. The glossary avoids the folder's name for the work order. Whether the path is a convention or a requirement was not settled.

## Out-of-date claims

Each is shown by the command or file in brackets.

- **The roadmap lists finished work.** `docs/07-roadmap.md`, section 1, lists the first replay on the sample repository as work not done. Issue 109 is closed (`gh issue view 109`). `docs/archive/plan-working-apps.md` says the same replay has not run.
- **Config keys missing from `docs/reference/configuration.md`.** `parallelism` and `limits.maxVerifyRounds` are in the config type, and `02-the-loop.md` and `handover` use them. The page documents neither. The `guards` row also lacks a comma between its two lists. (Compare the keys of `config.ts` with the table.)
- **`docs/reference/install.md`, "Which command and options does setup run?"** lists the setup flags without `--sandbox`, `--credential` or `--upgrade` (`forger --help`, the `setup` entry).
- **`docs/reference/pipeline.md`, the sample flowchart.** It shows `risk: builtin`. `forger pipeline --mermaid` prints `risk: SKILL.md`.
- **`docs/08-opinion-packs.md`, the docs pack table.** It omits `docs.catalogue-status` and `docs.roadmap-issues`, which are check opinions of the pack (`plugins/forger/packs/docs/pack.json`) and are what hold the two pages next to them.
- **`docs/reference/commands.md`, the slash command tables.** `/forger:critique` and `/forger:verify` have command files and no row (`plugins/forger/commands/`). The paragraph before the tables has a stray space before a full stop.
- **The engine is called `work` in prose.** `work catalogue`, `work hook`, `work intent` and `work ticket` appear in several pages. No command of that name exists: the launcher is `forger` and the long path ends in `work.ts`.
- **Two placeholders for the plugin folder.** `docs/getting-started.md` and `docs/worked-example.md` use `<forger>`. `docs/reference/commands.md` and `docs/using-forger-directly.md` use `<plugin>`. `docs/reference/install.md` uses `$FORGER_ROOT`, and `docs/run-sandboxed.md` uses the in-repository path. (`grep -n "<plugin>\|<forger>"`.)
- **Proven status of harnesses.** `docs/getting-started.md` states it three times and in the summary, `docs/reference/adapters.md` in its guards table and `docs/07-roadmap.md` in the item that tracks it. All say the same today, and all go stale together when the first one is proven. This is a transient status held in several places.
- **Roles, statuses and labels against the glossary.** No page uses a term from an `_Avoid_` line for the sense it forbids, apart from the label in contradiction 1.

## Verbosity

### `docs/02-the-loop.md`

- **Repeats another page.** The refusal of `verify` and `merge` on a changed engine and on another engine is told in the hook layer, again in `04-supervising.md`, in `reference/engine.md` and in the `verify` and `merge` rows of `reference/commands.md`. The fast-forward before the first pick is told here and in the Orient list of `04-supervising.md`. Worktrees, rebase and parallelism repeat `reference/commands.md`. The `worker_denied` event is explained in three pages.
- **Narrates history.** "A repo set up when these lived in `.claude/` keeps working" and "A run stored before plans were kept has none" tell what was true of older installs.
- **States a count or date that will go stale.** The sentence that three layers hold a worker, and the four forms a test result line is read in, are counts of a list that grows.
- **After the cut:** Roles; Files; The lifecycle of a request; Ticket statuses; Before the first pick (one paragraph); One engine iteration; The stages as data (short, pointing at `reference/pipeline.md`); Who merges a ticket; An open pull request; Invariants. The hook layer moves to `reference/safety.md`. The verifier, the bounded verify loop, worktrees, parallel workers and the state lease move to `reference/engine.md`, once each.

### `docs/04-supervising.md`

- **Repeats another page.** "Tools the manager calls" restates `reference/commands.md` entry by entry (`recover`, `decide`, `facts`, `report`, `watch`). The critique and triage sections restate `reference/skill-slots.md`. The checkout rule restates the hook layer. Orient and Dispatch both describe the supervisor and the lock.
- **Narrates history.** "A state file written before the run list existed reads as one in-flight run".
- **After the cut:** The supervisor (who starts it, what it does alone, what it tells the owner, settings, keeping it alive); The manager's session (first run, orient, intake including an outside pull request and dependency upkeep, order, dispatch, watch and verify, sync, report, retrospect); Approval reference. The rest moves to the pages above and is linked.

### `docs/05-refining-the-process.md`

- **Repeats another page.** "Measuring the process" is a long tour of `measure` flags, `worker_commands`, `worker_denials` and cost, all of which `reference/commands.md` and `reference/engine.md` state.
- **Narrates history.** The two worked examples retell an owner correction and a timed-out run, with the tickets that followed.
- **States a count.** "One of five signals" and "four of these" count lists on the page.
- **After the cut:** The signals; The ladder; Two loops; The steps; Hygiene; Evals as evidence; Measuring the process (a short list of the questions, with the command that answers each); The way down; Cadence; Writing to the catalogue, an ADR or a ticket. The comparison record and the owner-measures detail move to `reference/engine.md`.

### `docs/08-opinion-packs.md`

- **Repeats another page.** The `check` rows of `reference/commands.md` and the pack tables say the same thing twice for `structure`, `journeys`, `delivery` and `budgets`.
- **Holds paragraphs a table cell or a pack file should hold.** The ui pack section is one long paragraph covering capture, baselines, assertions and axe. The testing and safety sections hold command detail.
- **After the cut:** What a pack is; The rungs; Installing and the lock; Commands; Checks and waivers; then one short section for each pack, a table of opinions and a link to the pack's own file under `plugins/forger/packs/<pack>/files/` for the detail.

### `docs/getting-started.md`

- **Repeats another page.** The three non-default harness blocks differ only in a name and a folder. Each block, and the update advice, repeats `reference/install.md`. The Docker block repeats `run-sandboxed.md`.
- **States a status.** "Not yet proven by a real run", three times.
- **After the cut:** Check the prerequisites; Install forger (the default harness, then one table of the other harnesses with their setup line); Set up the repository; Plan the first tickets; Start the loop; Watch it; Recover from a halt; Next.

### `docs/reference/commands.md`

- **Holds paragraphs in table cells.** The `deps` and `check` rows run to paragraphs, and the `check` row restates a sub-command's help text.
- **After the cut:** Command surface; The engine CLI; one table for each group with one sentence per row; a Checks section where each check has its own short entry; a Dependency upkeep section for `deps`.

## Plan documents

No verdict is given on a decision record.

**Finished, could move to an archive folder or go:**

- `docs/plan-foundation.md`: its build order is the first tickets of the repository and all of them have merged. It guides nothing.
- `docs/plan-supervisor.md`: its tickets are closed and the decision is recorded in its decision record.

**Mostly built, owner to confirm what is left:**

- `docs/archive/plan-working-apps.md`: most of its units have shipped as packs, checks and the delivery step. It still names the first replay as not run, which is no longer true. Moving it before the owner has read its remaining units would lose the list.

**Still guide work:**

- `docs/archive/plan-install-by-skills.md`: the tickets it proposed are open.
- `docs/plan-what-forger-lacks.md`: its build order is in progress and its terms are in a decision record.
- `docs/plan-seeing-the-loop.md`, `docs/plan-serving-the-loop.md` and `docs/plan-input-from-an-interface.md`: spike outcomes that hold no ticket. They guide until the owner files or declines what they propose.
- `docs/plan-lightweight-decisions.md`: the same.

## What a check could hold

A check in `check docs` can catch these from now on, because each is a pure comparison of text with a file, a command's output or the tracker:

- **A command or flag a page names that the help text does not list.** Read the commands in backticks that follow `forger`, `work.ts` or a bare `work`, and the flags after them, and compare with the help text. This catches contradiction 4 and the bare `work` fault.
- **A config key the config type has and the configuration page lacks, or the reverse.** Compare the keys of the type with the first column of the table. This catches the missing keys.
- **A roadmap item whose issue is closed.** Extend `docs.roadmap-issues`, which already reads the issues. This catches the finished item.
- **A label, status or hook rule named in a table that no code sets.** Compare against the constants in the engine for labels and hook rule ids.
- **A pack's opinions missing from the table that lists them.** Compare `pack.json` with the page's table. This catches the docs pack gap.
- **A shipped slash command or skill with no row.** Compare `plugins/forger/commands/` and `plugins/forger/skills/` with the tables.
- **A sample that must match output.** A marked example with an `output` block already does this. The pipeline sample can use it: `pipeline --mermaid` is a read-only command.
- **A count word before a noun in a durable page** ("three layers", "five signals"), and a status such as "not yet proven". `docs.readme-no-transient` already does this for READMEs and could cover the numbered and reference pages.
- **The same paragraph in two pages.** A check that flags two paragraphs with the same long run of words finds the repeated refusal text.

These need a reader:

- Whether a page is for the right person, and whether it earns its place.
- Which of two pages should keep a repeated passage.
- Whether a hand-written sample still shows what a person sees, where the command cannot be run in a check (a command that needs a live loop).
- Whether a rule's stated reason is still true.
- Whether a decision record's status is right.

## Proposed tickets

In build order. The manager files each on the owner's word. Each is one page or one fault class, and none changes a decision record.

1. **Fix the wrong facts in the numbered pages.** Correct the label table in `docs/03-tickets.md` (contradiction 1), the skill-file sentence in `docs/02-the-loop.md` (contradiction 2) and its statuses (contradiction 5), and drop the finished item from `docs/07-roadmap.md`. Small and it unblocks the cuts.
2. **Fix the wrong facts in the reference pages.** The command tables (contradiction 3 and the missing rows), the config table (missing keys, the comma), the setup flags in `reference/install.md`, the pipeline sample, the docs pack table, the duplicate headings and the placeholders for the plugin folder.
3. **Fix the worked example.** Use `--issue`, and replace each hand-written output with a marked example whose output block `check docs` runs, where the command is read-only and needs no live loop; keep the rest as illustration and say so.
4. **Say the engine's command one way.** Replace the bare `work` prefix and the placeholders with one form in every page.
5. **Check docs compares names with the code.** Add the commands-and-flags check, the config-keys check and the roadmap-issue-closed check to `check docs`, each its own opinion id, with tests. They go before the cuts so the cuts cannot reintroduce the faults.
6. **Check docs compares the tables with the shipped files.** The pack opinions, the slash commands and the skills against their tables.
7. **Cut `docs/getting-started.md` to one path.** One install table, no repeated harness blocks. The detail stays in `reference/install.md`.
8. **Move the engine parts out of `docs/02-the-loop.md`.** The hook layer to `reference/safety.md`; the verifier, the verify loop, worktrees, parallel workers and the lease to `reference/engine.md`. Each passage once, with the repeats in the other pages replaced by links.
9. **Cut `docs/04-supervising.md`.** Drop the command digest, critique, triage and checkout sections in favour of links, and leave the supervisor, the session and the approval table.
10. **Cut `docs/05-refining-the-process.md`.** Move the measure detail to the reference, shorten the worked examples, remove the counts.
11. **Cut `docs/08-opinion-packs.md` and the long rows of `reference/commands.md`.** One short section per pack, the detail beside the pack; the `deps` and `check` rows as sections.
12. **Merge `reference/engine-development.md` into `reference/engine.md`.** Update the index and every link.
13. **Archive finished plans.** Move `docs/plan-foundation.md` and `docs/plan-supervisor.md` to an archive folder, and repoint links. The owner decides on `docs/archive/plan-working-apps.md` first.
14. **Check docs flags repeated and transient text in the long pages.** The count-word, status and repeated-paragraph checks, after the cuts, so it holds the result. Last, because it needs the cuts to be done to start green.
