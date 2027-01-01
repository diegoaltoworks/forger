# one-ticket

`run --ticket <n>` builds one named ticket in a worktree, verifies it, merges it
and ends. A CI job on an empty disk uses it.

## Files

- `drive.ts` - the iterations of the run. It starts another one only while a
  refused or unchecked pull request is still the run's to finish.
- `limits.ts` - the worker's time under the job's deadline, and whether a
  GitHub App token outlives it. Pure.
- `outcome.ts` - how the run ended, and its exit code. Pure.

`runner.ts` holds the lease and the lock for the run. `../../cli/run.ts` reads
the flags.

## May import

`../state` types only.
