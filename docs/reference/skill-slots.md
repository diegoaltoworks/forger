# Skill slots

The points of judgement in the loop, how a project maps a skill onto each, and
how to compare skills on one slot.

## Bring your own skills

Forger incorporates any skill you have installed. The points where a model does
judgement work are named **skill slots**, and each has a built-in forger step:

| Slot | Used by | Built-in step |
|---|---|---|
| `interview` | `plan` | numbered rounds of open decisions, each with a recommendation |
| `glossary` | `plan` | terms into `GLOSSARY.md`, decisions into `docs/adr/` |
| `prototype` | `plan` | creative intent only: two or three throwaway single-file HTML concepts that differ on the axis the brief leaves open; the owner's pick is recorded in the plan doc and the chosen one archived under `docs/progress/` |
| `design` | `plan` | a grey-box HTML wireframe under `docs/design/<ticket>/`, captured by `screenshot --wireframe` (with the ui pack); the `creative` and `product` flavours draw a finished style frame instead |
| `triage` | `plan` | the manager is given a report that is not yet a ticket: confirm it in the code, decide fix, already fixed, not a defect or needs more, draft tickets under `## Drafted tickets` and a reply to the reporter; nothing is filed, labelled, posted or closed |
| `test_first` | `auto-ticket` | failing test, then pass, then refactor |
| `review` | `auto-ticket` | the diff against the base, on standards and spec |
| `ci_review` | `auto-ticket` | beside `review`, when the `ci` pack is installed and the ticket changes CI: read the output of `check ci`, judge only what it cannot, never weaken or remove a required check (input to the worker, never a verdict) |
| `design_review` | `auto-ticket` | beside `review`, when the `ui` pack is installed and the change touches a screen: read the changed captures, the approved frame and the design direction file for hierarchy, states, copy, focus order and motion (input to the worker, never a verdict) |
| `diagnose` | `auto-ticket` | reproduce the red gate, one hypothesis, test it |
| `merge_conflicts` | `auto-ticket` | resolve by hand, re-run the gates |
| `risk` | `auto-ticket` | list what the change touches beyond the diff, run the tests for it, and write the `## Threat note` for the pull request when the diff is on a sensitive path (input to the worker, never a verdict) |
| `pr_body` | `auto-ticket` | write the PR body by `docs/03-tickets.md`; `pr-body` keeps `Closes #<n>` and the review sections |
| `critique` | `critique` | after a merged change the audience sees: say which of two versions of the captures is closer to the verbatim brief on feel, readability, feedback and fidelity; what got worse, or what a single version falls short of, is a proposed ticket; those above a threshold are filed, none blocks a merge |
| `retro` | `retro` | the retro steps as written |
| `decision_view` | `desk` | draw what waits for the owner as one accessible HTML or SVG file, severity against likely agreement, or as text tables |

The `critique` slot gives a fresh-context critic that can look at images the verbatim brief, the
reading of its references from the plan doc and the captures committed under `docs/screenshots/`;
its findings are ranked by severity, each tied to a capture, and `contract --slot critique`
validates them (a broken answer is retried once, then dropped). Verification checks a ticket's
criteria and nothing in it asks whether the whole still serves the brief, so on creative work the
critique feeds the backlog. The `triage` slot reads the report as data, and its reply names no
person, employer or other project; `contract --slot triage` validates the result, and filing,
labelling, posting and closing stay with the manager and the owner.

`test_first`, `review`, `ci_review`, `design_review`, `diagnose`, `risk`, `triage`, `prototype`, `style-frame`, `critique` and `decision_view` ship as full skills under
`skills/<slot>/SKILL.md`, with steps, red flags, exit criteria and the slot's
output contract, written for unattended runs. With nothing mapped, `skills --json`
and `pipeline --json` report them as `invoke: file`; if the file is missing the
one-line step above runs instead. A project's skills map or flavour still wins.

Map a slot to a skill in the `skills` section of `.forger/workloop.config.json`:

```json
{ "skills": { "review": "some-collection:code-review" } }
```

A slot can also point at a file, for a skill the harness will not invoke by name
(many collections mark their skills as user-invoked only):

```json
{ "skills": { "review": { "file": "skills/code-review/SKILL.md" } } }
```

A relative path is looked up in the project first, then under each installed
plugin's root, then under the forger plugin root. A path that leaves the project
through `..` is not taken from the project. An absolute path is used as it is.
The worker reads the file and follows it.

An unmapped slot, a skill that is not installed, or a file that is missing uses
the built-in step. The commands never name a skill: they run `skills --json`,
which reports for every slot how it is invoked (`invoke`: `skill`, `file` or
`builtin`), the resolved `path` of a file slot, and whether it is present. It
also reports the `preamble` and the `forbid` list.

## A diagram skill

The desk shows a diagram before its first question, so the `decision_view` step is
required. The skill that draws it is replaceable: without one, the built-in step
runs. For example, with the `diagram-design` skill installed:

```json
{ "skills": { "decision_view": "diagram-design" } }
```

`contract --slot decision_view` checks the result.

## A CI skill

`ci_review` works with every flavour, because it is its own slot: the general
`review` still runs. It runs when the `ci` pack is installed and the ticket names
a path under `.github/workflows` or `.circleci` in its `## Knock-on` section. Map
a CI skill onto it in the `skills` map or in a flavour of your own. Examples of
public skills are `ci-cd-and-automation` from agent-skills and `config` from the
CircleCI plugin:

```json
{ "skills": { "ci_review": "agent-skills:ci-cd-and-automation" } }
```

```json
{ "skills": { "ci_review": "circleci:config" } }
```

No command, template or shipped flavour requires one.

## Adding a slot

A project can add a judgement step of its own. Add the slot to a stage in
`.forger/pipeline.json`, and name the [contract](pipeline.md#output-contracts)
its result must meet:

```json
{ "add": [{"stage": "review", "slot": {"slot": "a11y_review", "contract": "review_findings"}}] }
```

Then map a skill to it, for example one kept in the repository:

```json
{ "skills": { "a11y_review": { "file": "skills/a11y-review/SKILL.md" } } }
```

`skills --json` lists the slot, and `contract --slot a11y_review` checks its result
against that contract. An added slot whose name forger ships in the same stage
takes the place of the shipped one. A new slot name has no built-in step, so
`pipeline` reports a problem when its skill is not installed or its file is missing.

## Comparing skills

Whether a built-in or a community skill is better at a slot is measured, not
argued. `evals/<slot>/<case>/` holds the cases for `review`, `design_review`,
`test_first`, `diagnose`, `risk` and `triage`: `input.md` is the task the skill
is given (a diff with a planted defect, a red gate's output, a ticket) and
`case.json` holds the facts the contract validator needs and the properties a
good result has. Every other file of a case is copied to the directory the skill
runs in.

A `design_review` case is a small page, its captures and one planted fault, which
`case.json` names. One case has no fault, and any finding there fails it.

```
work.ts eval --slot review --skill builtin
work.ts eval --slot review --skill some-collection:code-review
work.ts eval --slot review --skill path/to/SKILL.md --json
```

`--skill` is `builtin`, an installed skill's name, or a file. The skill runs on
every case through the project's harness; each result is scored by the slot's
contract validator plus the case's properties, and the scores are printed and
written to the output directory as a generated report. The exit code is 1 unless
every case passes. Run more than one skill on the same slot to compare them on the same
cases.

Every `skill` or `file` invocation starts with the engine-owned `preamble`: the
intent is the ticket and its spec, never ask the owner (an open question is a
decline), do not commit, push, merge or open pull requests (forger does), and do
not route to another skill or start a loop. A flavour's `forbid` lists the skills
of its collection the worker must not invoke: routers, loops and anything that
owns the process.

**Flavours.** A flavour is a named, versioned selection of skills: per slot an
ordered list of candidates, each a `skill` or a `file`, with optional `when`
conditions (`labels_any`, `labels_none`, `paths_any` over the ticket's knock-on
paths, `packs_all` over the installed opinion packs; every key present must hold).
The first candidate whose conditions hold and which is installed wins; otherwise
the built-in step, which is the implicit last candidate.

```json
{
  "name": "mine",
  "version": 1,
  "description": "A reviewer for UI tickets, the default otherwise.",
  "slots": {
    "review": [
      {"skill": "some-collection:ui-review", "when": {"labels_any": ["ui"]}},
      {"skill": "some-collection:review"}
    ]
  }
}
```

Shipped flavours live in `plugins/forger/flavours/` (`default` is forger's own
built-ins); a project adds its own as `.forger/flavours/<name>.json`, and a
project file beats a shipped one of the same name. The config picks one with
`"flavour": "<name>@<version>"`; the version pins the choice, and a flavour whose
version differs is refused until the owner changes the pin. `setup --upgrade`
reports a newer shipped version of the pinned flavour. No `flavour` is `default`.
The config's `skills` map still wins per slot, so a project configured with only
a `skills` map behaves as before.

`pipeline --json [--issue N]` shows the choice per slot for one ticket and the
reason: which candidate won, or why each one before the built-in did not.
`skills --json` resolves the flavour for a ticket with no labels and no paths.

**The `creative` flavour** maps no collection: it resolves the `design` slot to forger's own style-frame step, for games, demos and animation (see the creative pack).

**The `product` flavour** is for a product with screens. It maps `prototype` and
`design` to `frontend-design`, and `design_review` to `web-design-guidelines`.
Without `frontend-design`, the `design` slot runs forger's style-frame step, which
has a part for a task screen. Without their skill, `prototype` and `design_review`
fall back to their built-in steps. The `prototype` slot still runs only for creative intent, and
`design_review` only with the `ui` pack. See [design skills](../skills/design-skills.md).

**Shipped collection flavours.** `agent-skills`, `mattpocock-skills` and `pstack`
each map one collection onto the slots it fits, and `mixed` takes the strongest fit
per slot across all three. `/forger:setup` offers a flavour when its collection is
installed, or apply one directly with `setup --flavour <name>` (`--preset` is the
same). A flavour is a plain file: copy it to map another collection. Besides the
slot mapping it declares how to find the collection (`collection` and `plugin`
for a prefixed plugin install, `aliases` for the bare skill names of an install
without a prefix) and the `forbid` list, so detection and resolution work with or
without the prefix. A skill that refuses model invocation is mapped as a `file`,
relative to the plugin install. The pages under
[`docs/skills/`](../skills/README.md) cover each collection and show one request through the `mixed` flavour.

**The `design` slot** (ui pack) maps like any other. Examples: a Figma MCP
server for boards, a prototype skill from an installed collection, or artifacts
in an interactive session. Unmapped, the built-in step needs no tool: a static
grey-box wireframe in `docs/design/<ticket>/`, captured with
`screenshot --wireframe <ticket>`, which also audits the frame for accessibility.

