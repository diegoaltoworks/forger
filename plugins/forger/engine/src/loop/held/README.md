# held

The owner holds a pull request that changes a guard file. This folder
holds the guard paths, the match against a diff, and the reason given.

## Files

- `files.ts` - the default guard paths, the match against a diff's paths, and the
  reason text. Pure.
- `pr.ts` - reads the project's own guard paths and a pull request's changed
  files through the injected command port.

## May import

`checks`, `config` and `ports`.
