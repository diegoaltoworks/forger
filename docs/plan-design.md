# Plan: designs that are reliable, accessible and beautiful

The outcome of a spike. It holds no code and files no ticket.

**Recommendation: split design into three parts and give each its own decider.** Commands decide the floor, the owner decides the direction once, and a comparison informs the taste. Community skills fill the steps that need craft. None of them decides a merge.

## Goal

A person asks forger for a screen and gets one that works for everybody, looks as if it belongs to the product, and stays that way after the tenth ticket.

| Part | Question | Decider | Today |
|---|---|---|---|
| Floor | Can everybody use it, with real data, on a small screen? | A command | Partly held, with the gaps below |
| Direction | What should this product look like, and why? | The owner, once, written down | Approved per ticket and written nowhere durable |
| Taste | Is this version better than the last one? | A comparison, then the owner | Scored alone, after the merge |

## What forger has

- The `ui` pack: captures from a command, tokens, approved baselines, assertions on named states, axe-core and a keyboard walk.
- The `creative` pack and flavour: a finished style frame in place of a grey wireframe, for games and animation.
- The `prototype`, `design` and `critique` slots, each with a built-in step.

No collection forger maps today offers a skill for those three slots.

## What is missing

1. **The accessibility check passes pages it should not.** A test page had tap targets of 16 px, light text on a light gradient, text cut off by its box, and motion that ignored the reduced-motion setting. The axe-core run that forger makes returned no blocking finding.
   - `target-size` is the axe-core rule for the WCAG 2.2 minimum of 24 by 24 px. It is [off by default](https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md), and forger does not turn it on.
   - axe-core returned the gradient text as `incomplete`, which means that it could not decide. Forger drops that list, so an unanswered question reads as a pass.
2. **The owner approves a look before anything checks it.** `screenshot --wireframe` captures a frame and runs no audit. An approved palette can fail contrast later, when a change costs more.
3. **A product interface gets the grey wireframe.** Only the `creative` flavour draws a finished frame, and its text is about games.
4. **The direction is not kept.** Tokens hold the values and no file holds the reasons. Each worker starts again from its own habits.
5. **No step reviews a screen as a screen before the merge.** The `review` slot reads the diff on standards and spec. The critique runs after the merge.
6. **The critique scores one version from 1 to 5.** The evidence below says that this is the weaker way to ask.
7. **No eval covers a design slot.** A claim that one design skill beats another cannot be tested.

## What the evidence says

- **Automation is a floor, not proof.** The maker of axe-core reports that its audits found [57% of issues by volume](https://www.deque.com/automated-accessibility-coverage-report/) with automation. It is a vendor's own figure. The rest needs a person.
- **A model's taste is weak, and weaker alone.** In [WebDevJudge](https://arxiv.org/html/2510.18560v1) the best model agreed with the reference on 66% of pairs, and people on 85%. Comparing two versions beat grading one.
- **Experts disagree about beauty.** In [DesignPref](https://arxiv.org/html/2511.20513v1) professional designers reached an agreement of 0.25 on Krippendorff's alpha. So "beautiful" needs an owner, not a threshold.

This is why a critique must never block a merge, and why the direction belongs to the owner.

## Good practices

Each practice names what holds it. "New" means a ticket below adds it.

1. **Start from the subject.** Write who uses the screen, their one task and the real content before any layout. Held by the ticket template.
2. **Choose between real directions.** Show two or three that differ in idea, not in tint. Held by the `prototype` slot.
3. **Write the direction down once.** Keep the values and the reasons in one file that every worker reads. New.
4. **Check the frame before the owner sees it.** The owner chooses only between looks that pass the floor. New.
5. **Use tokens for every value.** Held for colour by `ui.tokens`.
6. **Design every state.** Empty, loading, failed and full. Held by the ticket template and named states.
7. **Use the worst believable data.** The longest real name, one item, no items, and text at 200%. New.
8. **Meet WCAG 2.2 AA.** An undecided result is a question to answer, not a pass. New.
9. **Move with a reason, and stop when asked.** New for the reduced-motion part.
10. **Compare, do not score.** Put the approved frame, the version before and the version after side by side. New.
11. **Turn each correction into a rule.** When the owner corrects a look, record it with the reason in the direction file, or in a check when one can hold it. New.

## Skills to use as flavours

These were read at their source. None was run on the evals, so each fit is a proposal until the last ticket measures it.

| Skill | Licence | Fits | Use it |
|---|---|---|---|
| [frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) | Apache-2.0 | `prototype`, `design` | **Yes, first choice.** It starts from the subject, plans tokens before code and names the habits that make a page look generated |
| [web-design-guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines) | MIT | the new `design_review` | **Yes, first choice.** It gives findings by file and line, and its rules are a pinned copy, so it needs no network |
| [emilkowalski/skills](https://github.com/emilkowalski/skills) | MIT | `prototype` (as a file), `design_review` for motion | **Yes, as an option.** `prototype` asks for versions that really differ. `improve-animations` has a review form that edits nothing. `break-ui` is the source of practice 7 |
| [accessibility-engineering](https://github.com/addyosmani/agent-skills/tree/main/skills/accessibility-engineering) | MIT | `design_review` for accessibility | **Yes, as an option.** It belongs to a collection forger maps already. It downloads its tools when it runs, so a sandbox may refuse it |
| [impeccable](https://github.com/pbakaus/impeccable) | Apache-2.0 | work with the owner present | **Not unattended.** It waits for the owner to pick on a page it serves, and runs its own program. Its critique rubric is good reading |
| [taste-skill](https://github.com/Leonxlnx/taste-skill) | MIT | work with the owner present | **Not unattended.** It installs a hook that can hold the end of a session for minutes |
| [AccessLint](https://github.com/AccessLint/skills) | MIT | none | **No.** Its regression check stashes the working tree, and it runs unpinned tools |
| [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | MIT | none yet | **Not judged.** It is a large catalogue of styles, and only its introduction was read |

Where a skill and the owner's direction disagree, the direction wins. Two of these skills ban looks that a brief may ask for.

### The direction file

Use [DESIGN.md](https://github.com/google-labs-code/design.md), an open format: token values at the top and the reasons in prose. Its own tool checks token references and contrast. The format calls itself alpha, so forger should read a small part of it: colours, type and the reasons.

The [Design Tokens format](https://www.designtokens.org/tr/2025.10/) is stable and suits exchange between tools. It holds values and no reasons, so it does not replace the file.

## Decisions for the owner

1. **One flavour or two?** I recommend a new `product` flavour beside `creative`. A task screen and a game need different steps.
2. **Does the direction file become required?** I recommend no. Offer it when the `ui` pack is installed, and check it only when it exists.
3. **Do the stricter accessibility checks fail or warn at first?** I recommend that tap targets fail, because that is a published minimum. An undecided contrast warns until a person answers it.
4. **May the critique block?** I recommend no.

## Out of scope

- Native mobile screens. The captures and audits run in a browser.
- Generated images, and tools that need a design account.
- A claim of WCAG conformance. That needs people, including people who use assistive technology.

## Build order

1. The floor: the first four tickets. They need no new skill and help every project with a screen.
2. The direction and the flavour: the next three.
3. The measure: the last two. Change the shipped mapping only on their result.

## Drafted tickets

### check a11y fails small tap targets and reports what axe could not decide
Priority: P1
Phase: expand

#### Problem

The accessibility check passes a page with tap targets under the WCAG 2.2 minimum. It also drops each result that axe-core could not decide, so text on a gradient reads as a pass.

#### What to build

Turn on the `target-size` rule in `plugins/forger/engine/src/adapters/playwright.ts`. Carry the `incomplete` results through the port. In `plugins/forger/engine/src/checks/ui/a11y.ts`, a serious or critical undecided result is a warning that names the element and says how to answer it. A waiver records the answer.

#### Acceptance

- [ ] The test `a tap target under 24 px is a finding` in `plugins/forger/engine/src/checks/ui/a11y.test.ts` passes
- [ ] The test `an undecided contrast result is a warning, not a pass` in `plugins/forger/engine/src/checks/ui/a11y.test.ts` passes
- [ ] The test `a waived undecided result is silent` in `plugins/forger/engine/src/checks/ui/a11y.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The auditor port, the `ui` pack version and its opinions page, and projects whose small targets start to fail.

#### Blocked by

none

### screenshot --wireframe audits the frame before the owner sees it
Priority: P1
Phase: expand

#### Problem

The owner approves a look that nothing has checked. A palette that fails contrast is found after screens are built on it.

#### What to build

`screenshot --wireframe` runs the audit of `check a11y` on the page it captures, at every viewport and theme. A blocking finding is printed, the images are still written, and the command exits 1. When axe-core is missing, it says that the frame was not audited. The `design` steps tell the author to fix findings before showing the frame.

#### Acceptance

- [ ] The test `a frame with low contrast exits 1 and still writes its images` in `plugins/forger/engine/src/ui/wireframe.integration.test.ts` passes
- [ ] The test `a frame that could not be audited says so` in `plugins/forger/engine/src/ui/wireframe.integration.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The `style-frame` skill, the built-in design step, the command reference and the `ui` pack page.

#### Blocked by

check a11y fails small tap targets and reports what axe could not decide

### A named state fails when its text is cut off or spills out
Priority: P2
Phase: expand

#### Problem

A screen looks right with short sample data and breaks with a real name. `measure` finds this only when somebody runs it by hand.

#### What to build

An assertion `fits` for a state in `.forger/ui.json`. It takes a selector or a list, and fails when text is clipped or the page scrolls sideways, at a text scale of 100% and 200%. It reuses the measuring code in `plugins/forger/engine/src/ui/fit.ts`. The `ui` page explains how to declare a state with the worst believable data.

#### Acceptance

- [ ] The test `clipped text fails the fits assertion` in `plugins/forger/engine/src/ui/assertions.test.ts` passes
- [ ] The test `a page that scrolls sideways fails the fits assertion` in `plugins/forger/engine/src/ui/assertions.test.ts` passes
- [ ] The test `text that wraps inside its box passes` in `plugins/forger/engine/src/ui/assertions.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The `ui.json` reader, the page probe, the configuration reference and the `ui` pack page.

#### Blocked by

none

### A page that keeps moving under reduced motion is a finding
Priority: P2
Phase: expand

#### Problem

The rule that motion respects the viewer's setting is held by nothing, and only the `creative` pack states it.

#### What to build

`check a11y` opens each route with reduced motion set and lists the animations that still run after the page settles. An endless one is a warning that names the element. The opinion moves to the `ui` pack as `ui.reduced-motion`. A canvas cannot be read this way, and the page says so.

#### Acceptance

- [ ] The test `an endless animation under reduced motion is a warning` in `plugins/forger/engine/src/checks/ui/a11y.test.ts` passes
- [ ] The test `an animation that ends is no finding` in `plugins/forger/engine/src/checks/ui/a11y.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The auditor port, both packs and their versions.

#### Blocked by

check a11y fails small tap targets and reports what axe could not decide

### A project keeps its design direction in one file that each worker reads
Priority: P2
Phase: expand

#### Problem

Tokens hold values and no file holds the reasons. Each worker guesses the look again, and a correction from the owner is lost after its ticket.

#### What to build

An optional `DESIGN.md`, named by `direction` in `.forger/ui.json`. A pure reader in `plugins/forger/engine/src/checks/ui/direction.ts` takes the colours, the type and the headings. `check ui` fails a colour that the file and the token file give different values, and a declared text pair below WCAG AA contrast. The slice of a `ui` ticket names the file. The plan step writes the owner's pick there, and a correction only in the owner's words.

#### Acceptance

- [ ] The test `a colour that differs from the token file is a finding` in `plugins/forger/engine/src/checks/ui/direction.test.ts` passes
- [ ] The test `a declared text pair below AA contrast is a finding` in `plugins/forger/engine/src/checks/ui/direction.test.ts` passes
- [ ] The test `a project with no direction file has no finding` in `plugins/forger/engine/src/checks/ui/direction.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The `ui.json` reader, the ticket slice, the plan command, the glossary and the configuration reference.

#### Blocked by

none

### A ticket that changes a screen gets a design review before the merge
Priority: P2
Phase: expand

#### Problem

The review step reads a diff on standards and spec. Nothing reads the screen as a screen until after the merge.

#### What to build

A slot `design_review` in the review stage with the `review_findings` contract. It runs when the `ui` pack is installed and the change touches a screen. The built-in step in `plugins/forger/skills/design_review/SKILL.md` reads the changed captures, the approved frame and the direction file. It covers hierarchy, states, copy, focus order and motion, and cites a capture or a line for each finding. Its result is input to the worker and never a verdict.

#### Acceptance

- [ ] The test `a ui change resolves the design_review slot` in `plugins/forger/engine/src/pipeline/resolve.test.ts` passes
- [ ] The test `a change with no screen skips design_review` in `plugins/forger/engine/src/pipeline/resolve.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The default pipeline, the slot reference, the pipeline drawing and the time a `ui` ticket takes.

#### Blocked by

A project keeps its design direction in one file that each worker reads

### A product flavour draws a finished frame for an ordinary interface
Priority: P2
Phase: expand

#### Problem

An ordinary product gets a grey wireframe, so the owner approves a layout and never a look. The design skills people already use have no place in a shipped flavour.

#### What to build

`plugins/forger/flavours/product.json`. It maps `prototype` and `design` to frontend-design, and `design_review` to web-design-guidelines, each with the built-in step last. The style-frame step gains a part for a task screen: real content, one main action, and its empty and failed states. A page under `docs/skills/` says which skills do not suit an unattended run, and why.

#### Acceptance

- [ ] The test `the product flavour falls back to the built-in steps when nothing is installed` in `plugins/forger/engine/src/pipeline/flavour.test.ts` passes
- [ ] The test `the product flavour picks frontend-design for the design slot when it is installed` in `plugins/forger/engine/src/pipeline/flavour.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

`setup --flavour`, the skill collection pages and the getting started page.

#### Blocked by

A ticket that changes a screen gets a design review before the merge

### The critique compares versions in place of scoring one
Priority: P2
Phase: expand

#### Problem

The critique gives one version a score from 1 to 5. Studies find that a model judges two versions better than one.

#### What to build

When a capture exists on the base, the critic gets the version before, the version after and the approved frame. For each dimension it says which version is closer to the brief, or neither. It is asked twice with the order swapped, and an answer that changes with the order counts as neither. A dimension that got worse can become a ticket. A new screen has no earlier version, so it is compared with the approved frame.

#### Acceptance

- [ ] The test `an answer that changes with the order counts as neither` in `plugins/forger/engine/src/critique/critique.test.ts` passes
- [ ] The test `a dimension that got worse becomes a finding` in `plugins/forger/engine/src/critique/critique.test.ts` passes
- [ ] The test `a new screen is compared with the approved frame` in `plugins/forger/engine/src/critique/critique.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The `critique` contract, the critique skill, the records already written and the cost of a critique.

#### Blocked by

none

### Design skills are measured on the same planted faults
Priority: P2
Phase: expand

#### Problem

No eval covers a design slot, so the choice of a design skill rests on its reputation.

#### What to build

Cases under `plugins/forger/evals/design_review/`. Each holds a small page, its captures and one planted fault: a missing failed state, a focus order that jumps, two main actions, a vague error message, and motion with no reason. One case has no fault, and a finding there counts against the skill. `eval --slot design_review` scores them.

#### Acceptance

- [ ] The test `each design_review case names its planted fault` in `plugins/forger/engine/src/pipeline/eval.test.ts` passes
- [ ] The test `a finding on the case with no fault fails that case` in `plugins/forger/engine/src/pipeline/eval.test.ts` passes
- [ ] `bun run check` in `plugins/forger/engine` exits 0

#### Knock-on

The eval reader and the slot reference.

#### Blocked by

A ticket that changes a screen gets a design review before the merge
