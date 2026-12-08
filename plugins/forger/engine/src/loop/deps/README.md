# deps

Which version each direct dependency should move to, the tickets that move it
there, and the bot pull requests they overtake. It writes and installs nothing
in the repository.

## Files

- `plan.ts` - the target of each dependency and the `bumps`, `majors` and
  `held` lists. Pure.
- `version.ts` - version order, and the lowest version a declared range names.
  Pure.
- `manifests.ts` - the dependencies of the root and workspace packages, with
  the version in use. Reads files.
- `registry.ts` - a package's versions, publish times and stable tag, and
  where its release notes are, through an injected `CapturingRunner`.
- `report.ts` - puts the three together and formats the text.
- `tickets.ts` - the tickets a plan becomes, which an open ticket already holds,
  the cap, and each ticket's text. Pure.
- `file.ts` - files them through an injected tracker.
- `advisories.ts` - reads the answer of `deps.advisory_command`.
- `bot-prs.ts` - what a bot pull request proposes, and whether a ticket or the
  base branch covers it. Pure.
- `close.ts` - lists the open bot pull requests and closes the overtaken ones.

## Entry point

`index.ts`.

## May import

`config`, `ports`, `tracker` and `split`.
