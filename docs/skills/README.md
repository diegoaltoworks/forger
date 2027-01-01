# Skill collections

Forger carries its own steps, and any installed skill collection can take over
a step. This page shows the slot at each stage, the skill each collection offers
there, and one request through all of it.

The collections have a page each: [agent-skills](agent-skills.md),
[mattpocock-skills](mattpocock-skills.md) and [pstack](pstack.md).
The skills for screens have their own page: [design skills](design-skills.md).

## The rules

The [skill slots reference](../reference/skill-slots.md) covers how a flavour picks a skill per slot. It also covers the unattended preamble and the `forbid` list. `pipeline --json` shows each slot's winner for one ticket:

```
forger pipeline --json --issue 150
```

## Your own slots and skills

A skill does not have to come from a collection. Map any installed skill, or a
`SKILL.md` file in the project, to a slot in `.forger/workloop.config.json`. A
project can also add a slot of its own. See
[skill slots](../reference/skill-slots.md#bring-your-own-skills).

## What each collection offers per stage

An empty cell means the collection has no genuine fit and forger's own step runs.

| Stage | Slot | agent-skills | mattpocock-skills | pstack |
|---|---|---|---|---|
| intake | interview | `interview-me` | `grilling` | - |
| intake | glossary | `documentation-and-adrs` | `domain-modeling` | - |
| intake | prototype | - | - | - |
| intake | design | - | - | - |
| intake | triage | - | - | - |
| build | test_first | `test-driven-development` | `tdd` | `tdd` (file) |
| build | diagnose | `debugging-and-error-recovery` | `diagnosing-bugs` | - |
| review | review | `code-review-and-quality` | `code-review` | `interrogate` (file) |
| review | ci_review | `ci-cd-and-automation` | - | - |
| risk | risk | `doubt-driven-development`, `security-and-hardening` | - | `blast-radius` (file) |
| pr | pr_body | - | `pr` | - |
| pr | merge_conflicts | - | - | - |
| critique | critique | - | - | - |
| retro | retro | - | `retro` (file) | `reflect` (file) |
| desk | decision_view | - | - | - |

A skill that refuses model invocation, or that a human invokes by name, runs as a
file slot: forger reads its `SKILL.md` and follows it.

No shipped flavour maps `ci_review`. To use a CI skill,
[map it yourself](../reference/skill-slots.md#a-ci-skill).

## Using it

Install a collection, then record the flavour with `setup --flavour mixed`. [The skill slots reference](../reference/skill-slots.md) covers the pin and how to change one slot.

## One request through the mixed flavour

The owner says: "let people export their settings".

1. **Intake.** The interview slot of `plan` runs `grilling` from
   mattpocock-skills. It puts the open decisions to the owner, such as the
   format and the settings. It asks one at a time, with a recommended answer. The glossary slot runs
   `domain-modeling`, which records the term "export" in `GLOSSARY.md`. A ticket
   labelled `ui` also gets the design slot. That slot has no collection fit, so
   forger's wireframe step runs.
2. **Plan.** `auto-plan` turns the decisions into tickets in the backlog. No slot
   runs here.
3. **Build.** The worker takes one ticket. `test_first` runs `tdd` from
   mattpocock-skills: failing test, then the change. If a gate goes red, the
   `diagnose` slot runs `diagnosing-bugs`.
4. **Review.** `code-review-and-quality` from agent-skills reviews the diff
   against the ticket and leaves `review_findings`.
5. **Risk.** `blast-radius` from pstack, read as a file, lists what the change
   touches beyond the diff. A ticket labelled `security` gets
   `security-and-hardening` instead.
6. **PR.** `pr_body` runs `pr` from mattpocock-skills; forger checks the body
   against the ticket shape. If the rebase conflicts, forger's own step resolves
   it.
7. **Verify and merge.** Tools, no slots: `verify` records a verdict for the
   head, and `merge` squash-merges only on green.
8. **Retro.** `retro` reads the retro skill of mattpocock-skills as a file.
   It proposes how the process should change. The refinement loop lands it.

Run `pipeline --json` on the real ticket to see which candidate won each slot.
