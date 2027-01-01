# Forger

An unattended development loop for any model and harness: tickets are built one at a time
by headless workers, watched by a manager working with the owner, and the
process is refined from every correction and failure.

## People and roles

**Owner**:
The person the work is for; the only one who decides anything hard to undo.
_Avoid_: user (when meaning the owner), human (when meaning the owner), client

**Manager**:
The interactive session that works with the owner: intake, planning, ordering, judgement, reporting.
_Avoid_: supervisor (when meaning the session), orchestrator

**Supervisor**:
A long-running process with no AI in it that follows loops' events and acts by a fixed table.
_Avoid_: manager (when meaning the process), orchestrator

**Verifier**:
A fresh agent session the engine starts on a pull request's head. It judges each acceptance criterion and records a verdict; nothing merges without a passing one.
_Avoid_: reviewer (review is a separate step), tester

**Engine**:
The detached runner that picks the next ticket, starts workers (as many as `parallelism` allows), enforces the budget and halts on trouble.
_Avoid_: runner, loop (when meaning the process itself)

**Worker**:
A headless session that builds exactly one ticket, from branch to merged PR.
_Avoid_: agent (when meaning the worker), coder

## Work

**Ticket**:
One vertical slice of work, sized to one worker, with acceptance criteria.
_Avoid_: feature (when meaning a ticket), PRD feature, task (when meaning a ticket), story

**Design direction**:
The file that holds what a product should look like and why, named by `direction` in the ui config. Only the owner decides what it says.
_Avoid_: style guide, brand file

**Triage**:
Reading a new report against the code and turning it into drafted tickets and a drafted reply.
_Avoid_: filing (triage drafts and files nothing)

**Backlog**:
The set of tickets and their statuses that the engine selects from.
_Avoid_: PRD, queue

**Work order**:
The owner's current priority, written by the manager, read by every worker first.
_Avoid_: inbox

**Desk**:
Everything that waits for the owner, walked in one session. `desk` lists it with the evidence and the commands that answer each item, and answers none. `/forger:desk` walks the owner through it and records what they answer.
_Avoid_: inbox

**Creative intent**:
A planning request about how something looks, feels or plays rather than what it does, found by `intent` from the request text and the repo's dependencies.

**Brief**:
The owner's creative request, recorded verbatim at the top of the plan doc. Later steps judge the work against it.

**Reference**:
A work the owner names as a touchstone ("think <X>", "in the style of"). It is read as intent (feel, charm, readability), never as a spec to copy, and the plan states how it was read.

**Prototype**:
A throwaway single-file concept built before tickets on creative work, so the owner reacts to something real. Two or three are built, differing on the axis the brief leaves open; the chosen one is archived under `docs/progress/` as the reference and is never merged into the product source.

**Critique**:
A fresh-context look at a visual change against the owner's verbatim brief, after the ticket's own criteria have passed. On named dimensions it says which of the version before, or the approved frame for a new screen, and the version after is closer to the brief. A dimension that got worse, or a gap in a single version, is a finding phrased as a proposed ticket; findings above a threshold are filed, and a critique never blocks a merge.

**Gate**:
A command that must pass before work goes on, such as the project's `gates` command or an installed check.

**Verdict**:
The verifier's recorded judgement of each acceptance criterion on one pull request head.

**Halt**:
A stop of the whole loop that stays until it is cleared; the reason sits in the HALT file or on the tracker.

**Set-aside**:
A ticket the loop takes out of its picks and hands on, without halting.

**Waiver**:
A recorded exception to one opinion for one path, with the reason and who approved it, in `.forger/waivers.json`.

**Baseline**:
A committed record of what a check measured, which may get better and may not get worse.

**Harness**:
The program that runs a model session, its tools and its hooks; each one has an adapter.

**Skill slot**:
A named point where a model does judgement work, with a built-in forger step that an installed skill can replace through the `skills` section of the config.
_Avoid_: hook (when meaning a skill slot), plugin point

**Flavour**:
A named, versioned selection over the skill slots: per slot an ordered list of candidates, with the built-in step as the implicit last one. The config picks one by `name@version`; the `skills` map still wins per slot.

**Candidate**:
One skill or file a flavour offers for a slot, with optional conditions on the ticket (labels, paths, installed packs). The first candidate whose conditions hold and which is installed wins.

**Collection**:
An installed set of third-party skills, such as agent-skills, mattpocock-skills or pstack, that a flavour maps onto the skill slots. Forger takes a collection's skills and never its routers or loops.

**Preset**:
Another name for a shipped flavour that maps one collection; `setup --preset <name>` is `setup --flavour <name>`.

**File slot**:
A slot filled by reading a skill's `SKILL.md` and following it, instead of invoking the skill by name. Used for skills that refuse model invocation or that a human invokes.

**Opinion**:
One rule forger holds about how the work is done, with an id, the why, a rung on the refinement ladder and, when it has one, the check that enforces it.
_Avoid_: preference, guideline

**Pack**:
A named, versioned set of opinions with the files and checks that carry them, installed into a project by `setup` and recorded in the lock.
_Avoid_: bundle, module

**Lock**:
`.forger/forger.lock.json`: each installed pack's id and version and the hash of every file as it was installed. Written by `setup`, never by hand.
_Avoid_: manifest (that is the pack's own file)

**Hook policy**:
`.forger/hooks.json`: the boundaries the harness hook enforces on a worker. The default rules ship on and a project may add deny rules of its own; a dropped default needs a waiver.
_Avoid_: guard list, blocklist
