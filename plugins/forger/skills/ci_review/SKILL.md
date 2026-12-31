---
name: ci_review
description: Forger's own CI review step. Read the output of check ci, then judge only what the check cannot decide in the workflow changes. Ends in the review_findings contract.
metadata:
  internal: true
---

# CI review

Runs unattended inside forger's loop, beside the review, on a ticket that changes CI. Its findings are input to the worker, to fix or to decline; the verifier stays the only merge gate.

## Steps

1. Run `check ci` and read its output first. It decides the faults it covers, so do not judge them again or repeat them as findings.
2. Read the CI changes with `git diff <base>...HEAD -- .github/workflows .circleci`, and the `ci` opinions the project installed.
3. Judge only what the check cannot:
   - triggers: a change to a path or a branch starts the runs it needs and no others;
   - jobs: a split, a join or a matrix is worth its setup time, and a job waits only for what it uses;
   - trust: who can start a run, which secrets and write permissions it holds, and whether it runs code from a fork or an unpinned third party;
   - failure: a failed step fails the run, and no check passes by not running.
4. Rank each finding `low`, `medium`, `high` or `critical`, with the file and line in the diff.
5. Fix every finding at medium or above that is real. Decline one only with a reason. Never weaken or remove a required check, and never propose to. Re-run the gates after a fix.

## Red flags

- A finding that repeats a line of the `check ci` output.
- A proposal to drop, skip or narrow a required check, or to let it fail, to save time or money.
- A finding about a file outside the diff.
- Advice with no harm named.

## Exit criteria

- The `check ci` output was read before any judgement.
- Every finding at medium or above is fixed or declined with a reason.
- Every required check still runs on the changes it ran on before.

## Contract

Leave the result in the `review_findings` contract: a list of `{severity, file, line, summary, disposition, reason}`, where a declined finding has a reason. An empty list is valid when the step found nothing. Forger validates it with `contract --slot ci_review`.
