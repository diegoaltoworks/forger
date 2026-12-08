# deps

Which version each direct dependency should move to, and the tickets that move
it there. It writes and installs nothing.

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

## Entry point

`index.ts`.

## May import

`config`, `ports`, `tracker` and `split`.
