# checks/docs

`check docs`: the writing rules (ASCII punctuation, nothing personal, no
hard-coded skills) and the docs pack's rules (links, images, diagrams,
glossary terms). It reads every tracked text file.

## Files

- `docs-rules.ts`, `docs-content.ts`, `docs-slots.ts` - the rules. Pure. `docs-slots.ts` fails a shipped command file that names a slot none of its pipeline stages has.
- `docs-roadmap.ts` - the roadmap rule: every item under a numbered section links an issue that is open. Pure.
- `reference.ts` - the reference rules. A command or flag a page names is in the help text. The configuration table has the config type's keys. Pure.
- `tables.ts` - the packs, commands and skill slots pages against the shipped manifests, command files and skills. Pure.
- `docs-readme.ts` - the README rule: purpose first, short sentences, active voice, no transient facts. Pure.
- `writing.ts` - the writing warnings for a ticket or pull request body: the answer first, short sentences. It reads sentences as `docs-readme.ts` does. Pure.
- `examples.ts` - the runnable-example rule: the check runs a block marked `sh run` and compares its output with a following `output` block. Pure but for the injected command port.
- `docs-check.ts` - reads the project files and the denylist. Touches the world.
- `details-blocks.test.ts`, `install-commands.test.ts` - guard this repository's own pages: collapsible blocks render, and the install commands agree.

## Entry point

`index.ts`.

## May import

The core: `../waivers`, `packs`, `ports`.
