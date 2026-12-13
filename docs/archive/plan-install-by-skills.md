# Plan: installing forger with `npx skills add`

The owner chose this route as the preferred install; the [README](../../README.md#-install) leads with it.

A spike. It asks what it would take for `npx skills add diegoaltoworks/forger`
to install a working forger, and whether that should be the install the README
leads with. It recommends; it builds nothing.

## What the skills tool does

The tool (`npx skills`, listed at skills.sh) installs skills from a repository
into the folders each harness reads.

- **What it looks for.** A folder with a `SKILL.md` whose frontmatter has a
  `name` and a `description`. It searches the repository root, `skills/`, each
  harness's own skills folder, the paths a `skills.sh.json` at the root names,
  and the skills a `.claude-plugin/marketplace.json` or `plugin.json` declares.
  When it finds none there it searches the whole repository.
- **What it copies.** The skill's folder, into one shared folder in the project
  (or the user's home with `-g`), linked from each chosen harness's skills
  folder. Its documentation implies the files beside `SKILL.md` travel with it;
  that is not stated outright and has to be proven before anything relies on it.
- **What it never installs.** Slash command files, hooks, servers and
  programs. It runs no script from the repository after the copy.
- **What it hides.** A skill whose frontmatter says `metadata.internal: true`
  is left out unless the reader names it.
- **How a repository gets listed.** There is no registration. A repository
  appears on the site once people install from it.

## What it finds in forger today

`npx skills add diegoaltoworks/forger --list` runs and offers forger's built-in
step skills: review, risk, triage, the test-first step and the rest of
`plugins/forger/skills/`. It offers none of the entry points (`setup`, `plan`,
`work`, `desk`), because those are command files and not skills, and it brings
no engine.

This is worse than not working. A reader who installs what is offered gets
steps that end in contracts only the engine reads, and no way to start a loop.

## The gap

Forger is four things, and the skills tool carries one of them.

| Part | Travels through a skills install |
| --- | --- |
| Instructions (the entry points and the step skills) | Yes, as skills |
| The engine | No |
| The tool-call hook | No |
| The project's `.forger/` folder and tracker labels | No |

The last three already have one way in: `setup`. It installs the chosen packs,
installs the hook into the harness's project settings and, with `--harness`,
installs that harness's commands. So the question narrows to this: how does a
skills install get the engine onto the machine and run `setup` once.

## Options

### A. One bootstrap skill

The repository offers a single public skill, `forger`. Its instructions are
short: check for Bun and the tracker's tool, fetch the engine at the version the
skill names into a folder in the user's home, put the `forger` launcher on the
path, and run `forger setup --harness <the harness in use>`. `setup` then
installs everything else, as it does today. The step skills are marked
internal, so the listing shows one thing.

- Cost: small. One skill, one frontmatter line on each step skill, and a fetch
  step that pins a version.
- Keeps true by: the skill holds no copy of any command. There is nothing to
  drift.
- Weakness: the install is two steps for the reader (add the skill, then ask
  the harness to run it), and the fetch is done by a model following
  instructions until a script does it.

### B. Every entry point as a skill

Each command file is also published as a skill (`forger-plan`, `forger-work`
and so on), generated from the command files so the two cannot differ. They
call the engine through the launcher.

- Cost: a generator, a test that fails when its output is stale, and a second
  name for every command (`/forger:plan` in one install, `forger-plan` in
  another) in every document and diagram.
- Still needs A's fetch and `setup`, because skills carry no engine and no
  hook.
- Gains over A: the commands exist before `setup` has run. Nothing else.

### C. The engine inside a skill folder

The engine ships in the bootstrap skill's own folder, so the copy brings it.

- Cost: the engine in two places in the repository, or a build step that
  copies it.
- Rests on behaviour the tool does not promise: that every file in a skill's
  folder is copied, at any size.
- Puts a copy of the engine in every project, where the plugin route keeps one
  per machine.

### D. Leave it

Document that forger is a plugin and not a skill collection, and hide the step
skills from the listing so the command stops offering half a product.

- Cost: the frontmatter line and a sentence in the README.
- Loses: the route a reader of skills.sh expects, and the one install command
  that is the same in every harness.

## Recommendation

**Build A, after the first step of D.**

1. **Stop the misleading listing first.** Mark each step skill internal. This
   is right whichever option follows, and it is the smallest change.
2. **Then the bootstrap skill.** One public skill that fetches a pinned engine
   and runs `setup` for the harness in use. It reuses the one mechanism that
   already installs hooks and commands for each harness, so there is no second
   install path to keep working.
3. **Not B.** A second name for every command costs more in confusion than
   having the commands before `setup` is worth.
4. **Not C.** It depends on undocumented behaviour of someone else's tool.

### Should it be the official install?

Not yet, and not alone.

- **Lead with it only after a real run proves it** in at least two harnesses,
  one of them with no plugin system. The install guides already mark an
  unproven route as unproven; this one starts there.
- **Keep the plugin route where a harness has plugins.** It installs and
  updates the engine with the harness's own commands and needs no fetch step.
- **Once proven, the README can lead with one line** for every harness,
  `npx skills add diegoaltoworks/forger`, and keep the plugin commands in the
  block for the harness that has them. That is the owner's call when the proof
  exists.

## Build order

1. The step skills are internal: the listing offers nothing misleading.
2. A script fetches the engine at a named version into the user's home and
   puts the launcher on the path. It is the same script whichever route calls
   it, and it replaces the `git clone` line in today's guides.
3. The bootstrap skill, which runs that script and then `setup`.
4. A check that `npx skills add` on the repository lists exactly the public
   skill, so a new step skill without the internal mark fails a gate.
5. A real run in two harnesses, recorded as the other install routes are.
6. The README and the install guide, on the owner's word.

## What not to build

- A copy of each command as a skill.
- The engine inside a skill's folder.
- A hosted installer or a registry entry of forger's own: the listing is
  automatic.
- A post-install hook that rests on the skills tool running anything. It runs
  nothing.

## Open questions for the owner

1. Is fetching the engine into the user's home at first use acceptable, or
   must every install go through a package manager?
2. Should the engine also be published as a package, so the launcher is one
   install command with no fetch script? That would simplify step 2 and is a
   release decision.
3. Does the skills tool's use of install counts for its listing matter to
   forger? The reader can switch its telemetry off; forger cannot do that for
   them.
