# base-follow

Stops the loop from picking or counting a merged ticket again.

## Files

- `follow.ts` - before a pick, brings the main checkout to `origin/<base>` by
  fast-forward only. A checkout that cannot move is left as it is, and warns.
  The tickets the remote base marks completed are then read from there.
- `merged-before.ts` - tells whether the pull request of a run merged before the run
  started.

## May import

The core `ports`, and `../../tracker` for quoting.
