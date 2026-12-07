# deps

Which version each direct dependency should move to. It decides and prints:
it writes, installs and files nothing.

## Files

- `plan.ts` - the target of each dependency and the `bumps`, `majors` and
  `held` lists. Pure.
- `version.ts` - version order, and the lowest version a declared range names.
  Pure.
- `manifests.ts` - the dependencies of the root and workspace packages, with
  the version in use. Reads files.
- `registry.ts` - a package's versions, publish times and stable tag, through
  an injected `CapturingRunner`.
- `report.ts` - puts the three together and formats the text.

## Entry point

`index.ts`.

## May import

`config` and `ports`.
