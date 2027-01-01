# engine-home

The engine's own folder, outside every checkout and worktree. It holds the
verdict records and the key that seals them.

## Files

- `seal.ts` - where the folder is, where a repository's records sit in it, and
  the seal. The seal shows that the engine on this machine wrote a record.

## May import

`../verify-input` types only.
