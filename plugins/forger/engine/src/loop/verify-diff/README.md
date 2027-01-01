# verify-diff

The diff the verifier reads. A binary file, and a file matching
`verify.generated`, is one line with its path and its size before and after.

## Files

- `decide.ts` - splits a unified diff by file and replaces those sections. It
  keeps a section when it finds no path in it. Pure.
- `read.ts` - reads the pull request's diff, the globs of the base branch's
  config and the sizes. Globs it cannot read summarise nothing but binaries.
- `base-setting.ts` - one `verify` setting, and the gates and setup commands,
  from the base branch's config. A
  pull request cannot change how the engine verifies it.

## May import

`checks` (the glob matcher), `config` and `ports`.
