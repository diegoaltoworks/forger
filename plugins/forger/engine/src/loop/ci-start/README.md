# ci-start

GitHub can refuse to start a repository's Actions jobs. The red checks then say
nothing about the change.

## Files

- `refused.ts` - whether GitHub refused the jobs of a PR, and the texts that
  name that cause.
- `release.ts` - reruns the refused jobs and returns the tickets set aside for
  that cause once CI runs.

## May import

`ports`, the types of `loop/aside` and the pure files of `loop`.
