# packs

Opinion packs and what installs them: pack manifests and the lock, `setup`, and
the skill slots a project can plug its own skills into.

## Files

- `packs.ts` - parsing manifests and the lock, listing packs and opinions;
  reads the pack directories and hashes the files it records.
- `setup.ts` - installs the chosen packs into a project, never overwriting.
  Writes files.
- The safety pack's `.github/workflows/dependency-merge.yml` comes from
  `../dependency-merge`. `setup` writes it when missing. `upgrade.ts` treats it
  like any pack file.
- `upgrade.ts` - `setup --upgrade`: the pure classifier over the lock, disk and
  pack hashes, and the shell that applies it. Never overwrites a file whose
  hash differs from the lock. Writes files.
- `coverage-advice.ts` - what the testing pack's coverage check needs from
  the gates. It tells if the lcov report is missing and which flag writes it. Pure.
- `deps-setup/` - the cooldown and grouping settings setup prints for a
  dependency bot it finds. Reads; writes nothing.
- `starter/` - the skeleton for a repository with no source file.
  `choose.ts` picks it (pure). `install.ts` copies it and never overwrites.
- `structure-defaults.ts` - fills the structure config setup has just written
  from the repository and records the baseline. Writes files.
- `structure-setup/` - what the tree says at setup: folders over the limit and
  folders that import `server-only`. Pure.
- `skills.ts` - resolves each slot to a configured skill or its built-in
  fallback. It reads the shipped flavours that map a collection (as presets)
  and the installed skills.

The parsing and listing functions in each are pure; the loaders read files.

## Entry point

`index.ts`.

## May import

Nothing outside the folder.
