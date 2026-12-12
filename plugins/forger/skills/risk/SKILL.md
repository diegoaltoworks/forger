---
name: risk
description: Forger's own risk step. List what the change touches beyond the diff, run the tests for it, and write the threat note when the diff is on a sensitive path. Ends in the risk_report contract.
metadata:
  internal: true
---

# Risk

Runs unattended inside forger's loop, after the review. Its findings are input to the worker, to fix or to explain; the verifier stays the only merge gate.

## Steps

1. List what the change touches beyond the diff: callers of a changed function, stored data and its readers, configuration, docs and other packages that consume it. Give each a path and why it is affected.
2. Run the tests for those. Record each command and its exit code; a skipped test is a finding, not a pass.
3. Read `sensitive_paths` from `.forger/safety.json`. When the diff touches one, write the `## Threat note` section for the pull request body:
   - what changes;
   - what can go wrong: who may now do what they could not, what input is now trusted, what secret or data is now reachable;
   - what the change does about each;
   - the test that shows it.
   When the diff touches none, write no note.
4. Report the contract.

## Red flags

- A note that says nothing can go wrong.
- A note that restates the diff instead of naming a harm.
- A check of access that only the caller makes, so a second caller skips it.
- A harm named with no test behind it.
- A `beyond_diff` entry with no reason, or a command recorded without its exit code.

## Exit criteria

- Every area touched beyond the diff is listed or ruled out with a reason.
- The tests for them ran and their exit codes are recorded.
- A diff on a sensitive path has a `## Threat note` ready for the pull request body.

## Contract

Leave the result in the `risk_report` contract: `beyond_diff[{path, why}]` and `ran[{command, exit}]`. Forger validates it with `contract --slot risk`. The threat note is not part of the contract; it goes into the pull request body.
