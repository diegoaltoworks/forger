# The pipeline

The stages a request goes through, the pipeline definition as data, and the
shapes each slot leaves behind.

## The pipeline

The roles, the lifecycle of a request, ticket statuses and the engine's
outcome decision are drawn in [`docs/02-the-loop.md`](../02-the-loop.md).

<p align="center">
  <a href="../../assets/diagrams/forger-commands-light.svg">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../assets/diagrams/forger-commands-dark.svg">
      <img alt="The loop's steps, each with the forger command that runs it." src="../../assets/diagrams/forger-commands-light.svg">
    </picture>
  </a>
</p>

<p align="center">Open at full size: <a href="../../assets/diagrams/forger-commands-light.svg">light</a>, <a href="../../assets/diagrams/forger-commands-dark.svg">dark</a></p>

- **Plan**: `plan` grounds itself in the repo, interviews you in rounds over the
  frontier of open decisions (numbered questions, each with a recommendation),
  then writes a plan doc, ADRs, issues and queued tickets. Vocabulary lives in
  `GLOSSARY.md`, decisions in `docs/adr/`. A request with creative intent (found by
  `forger intent`) first gets a creative-brief round: the brief is kept verbatim and
  creative choices come as contrasting options.
- **Intake**: anything labelled `ready-for-agent`, from a planner or a human, is
  adopted into the backlog by the planners and by the worker's work order step, with
  blocking edges mapped to `depends_on`. Issues labelled `wayfinder:*` are
  decisions, not work, and the loop never touches them.
- **Build**: the worker implements one ticket test-first, reviews its own diff on
  standards and spec, makes one honest diagnosis attempt when a gate is red, and
  resolves merge conflicts by hand rather than aborting.

## The pipeline as data

The stages and their order are a definition shipped with the plugin
(`pipeline/default.json`): for each stage its command, inputs, slots (each with
the contract name of its output, an optional `on` event and an optional `when`
condition on the ticket's labels, knock-on paths and the installed packs) and the
gate after it. The `screen` condition holds when the ticket is labelled `ui`, or a
knock-on or changed path matches `paths` in `.forger/ui.json`.
`pipeline --json [--issue N] [--stage ID]` resolves it for a ticket against the
`skills` mapping and what is installed, and gives the reason for every choice.

`pipeline --mermaid [--issue N] [--stage ID]` prints the same resolved plan as one
mermaid flowchart instead (it is refused with `--json`): a box per stage, a rounded
node per slot that runs with what fills it and the event it waits for, and a hexagon
for each gate. Skipped slots and disabled stages are not drawn. For the default
flavour with nothing installed it prints:

```mermaid
flowchart TD
  s0["intake (plan)"]
  s0_k0("interview: builtin")
  s0 --> s0_k0
  s0_k1("glossary: builtin")
  s0_k0 --> s0_k1
  s0_k2("prototype on creative_intent: SKILL.md")
  s0_k1 --> s0_k2
  s0_k3("triage: SKILL.md")
  s0_k2 --> s0_k3
  s0_g{{"gate: check docs"}}
  s0_k3 --> s0_g
  s1["plan (auto-plan)"]
  s0_g --> s1
  s1_g{{"gate: backlog --json"}}
  s1 --> s1_g
  s2["build (auto-ticket)"]
  s1_g --> s2
  s2_k0("test_first: SKILL.md")
  s2 --> s2_k0
  s2_k1("diagnose on gate_red: SKILL.md")
  s2_k0 --> s2_k1
  s2_g{{"gate: gates"}}
  s2_k1 --> s2_g
  s3["review (auto-ticket)"]
  s2_g --> s3
  s3_k0("review: SKILL.md")
  s3 --> s3_k0
  s3_g{{"gate: contract review_findings"}}
  s3_k0 --> s3_g
  s4["risk (auto-ticket)"]
  s3_g --> s4
  s4_k0("risk: SKILL.md")
  s4 --> s4_k0
  s4_g{{"gate: contract risk_report"}}
  s4_k0 --> s4_g
  s5["pr (auto-ticket)"]
  s4_g --> s5
  s5_k0("pr_body: builtin")
  s5 --> s5_k0
  s5_k1("merge_conflicts on rebase_conflict: builtin")
  s5_k0 --> s5_k1
  s5_g{{"gate: rebase"}}
  s5_k1 --> s5_g
  s6["verify (verify)"]
  s5_g --> s6
  s6_k0("verify: builtin")
  s6 --> s6_k0
  s6_g{{"gate: verify --json"}}
  s6_k0 --> s6_g
  s7["merge (auto-ticket)"]
  s6_g --> s7
  s7_g{{"gate: merge --json"}}
  s7 --> s7_g
  s8["critique (critique)"]
  s7_g --> s8
  s8_k0("critique: SKILL.md")
  s8 --> s8_k0
  s8_g{{"gate: contract critique"}}
  s8_k0 --> s8_g
  s9["retro (retro)"]
  s8_g --> s9
  s9_k0("retro: builtin")
  s9 --> s9_k0
  s9_g{{"gate: check"}}
  s9_k0 --> s9_g
  s10["desk (desk)"]
  s9_g --> s10
  s10_k0("decision_view: SKILL.md")
  s10 --> s10_k0
  s10_g{{"gate: contract decision_view"}}
  s10_k0 --> s10_g
```

A project may add `.forger/pipeline.json`, an overlay that can only disable a
stage, add a slot to a stage or replace a stage's gate. An added slot takes the
place of a shipped slot with the same name in that stage:

```json
{
  "disable": ["risk"],
  "add": [{"stage": "review", "slot": {"slot": "review_security", "contract": "review_findings"}}],
  "gates": {"build": "make test"}
}
```

An overlay key that names no stage, any other key, a slot with a contract that
does not exist, or an [added slot](skill-slots.md#adding-a-slot) with no
installed skill is reported under `problems` and the command exits 1.

## Output contracts

Every slot leaves a result in a named shape, and `contract` checks it:

```bash
bun ${FORGER_PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/bin/work.ts contract --slot review --file <path> [--issue N] [--ticket ID --attempt N] --json
```

It prints `{ok, problems}` (plus `next` when not ok) and exits 1 unless the
result is ok. The contracts are `decisions`, `glossary_entries`, `wireframe`, `concepts`,
`tests_written`, `diagnosis`, `review_findings`, `risk_report`, `pr_body`,
`rebase_clean`, `verdict`, `retro_proposals`, `critique`, `triage` and
`decision_view`. Each validator is a pure
function over the parsed result and facts the command gathers: the diff's paths,
the ticket's acceptance criteria, the gates command. `verdict`, `pr_body` and
`rebase_clean` go through the loop's own validators.

When a result fails, `next` says what to do: retry the same skill once with the
problems shown, then run the built-in step, then decline the ticket with reason
`unclear`. With `--ticket` each attempt is recorded as a `contract_attempt`
event. The contract suffix, one string per contract generated from its shape,
tells a skill where to write its result and in what shape.

