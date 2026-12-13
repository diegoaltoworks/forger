# Notes for the owner

What only the owner can do. Workers and the manager add to this; the owner
clears items.

## Owner steps

- **Upload the repository social preview.** In the repository's GitHub settings,
  under Social preview, upload `assets/brand/social-preview.png`. No API sets it.

- **Scoped GitHub token for the loop.** The loop needs a token scoped
  to the repository's owner, and it must not change the active `gh` account.
  Start the engine with `GH_TOKEN` set to that token in its environment only,
  for example `GH_TOKEN=$(gh auth token --user <owner-account>)`.
- **Run the engine from source**: `bun plugins/forger/bin/work.ts run --continuous`
  from the repository root.
- **The worker is forger itself**, installed at local scope from this checkout:
  the install commands in `docs/reference/install.md`, with
  this checkout as the marketplace and `--scope local`.
- **Create `.forger-denylist`** (untracked) with the personal and
  project-specific terms the docs check must reject, one per line.
