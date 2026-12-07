# ci-proof

Takes a criterion's verdict from the head's checks when `verify.ci_proves`
lists its command. The verifier does not run it.

## Files

- `decide.ts` - which criteria the checks prove. Pure.
  - The criterion is the command in backticks, then "exits 0", "passes" or
    "succeeds".
  - Every named check must have succeeded. A skipped check ran nothing.
  - While a named check can still succeed, the criterion waits for it.
- `read.ts` - reads the entries from the base branch's config, and the checks
  of the exact head. Anything it cannot read proves nothing.

## May import

`config`, `ports`, `loop/verify-diff` (the base branch's settings) and the
pure files of `loop`.
