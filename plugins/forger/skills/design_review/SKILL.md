---
name: design_review
description: Forger's own design review step. Read the changed captures as screens, against the approved frame and the design direction. Ends in the review_findings contract.
metadata:
  internal: true
---

# Design review

Runs unattended inside forger's loop, beside the review, on a change that touches a screen. The review reads the diff; this step reads the screen. Its findings are input to the worker, to fix or to decline; the verifier stays the only merge gate.

## Steps

1. Find the changed captures under `docs/screenshots/` with `git diff --name-only --merge-base origin/<base>` and `git status`. If the change touches a screen and no capture shows it, run `screenshot` first.
2. Read what the screen must be: the ticket, the approved frame its Design review section links, and the file named by `direction` in `.forger/ui.json`. Skip what does not exist. Where your taste and the direction file disagree, the direction file wins.
3. Open each changed capture as an image, at every viewport and theme.
4. Judge the screen:
   - hierarchy: the main action and the main content are seen first, and spacing groups what belongs together;
   - states: empty, loading, failed and full are designed, and long real content fits;
   - copy: each label and message says what happens next, in the project's words;
   - focus order: the Tab key follows the reading order, and focus is visible;
   - motion: each movement has a reason and stops under reduced motion.
5. A capture cannot show focus order or motion. Read the markup and styles in the diff for those.
6. Do not repeat what `check ui` and `check a11y` decide; run them and fix their findings as they are.
7. Rank each finding `low`, `medium`, `high` or `critical`. Cite a capture (its path, line 1) or a line of the diff.
8. Fix every finding at medium or above that is real, and take the captures again. Decline one only with a reason. Re-run the gates after fixing.

## Red flags

- A finding with no capture or line behind it.
- A finding that argues with a choice the direction file or the approved frame decides otherwise.
- "Looks good" without having opened the images.
- A redesign wider than the ticket.
- A result written as a pass or a fail of the ticket.

## Exit criteria

- Every changed capture was opened.
- Hierarchy, states, copy, focus order and motion were each judged.
- Every finding at medium or above is fixed or declined with a reason.
- The captures show the screen after the last fix.

## Contract

Leave the result in the `review_findings` contract: a list of `{severity, file, line, summary, disposition, reason}`, where a declined finding has a reason. Each file is in the diff, so commit the captures before the result is checked. An empty list is valid when the step found nothing. Forger validates it with `contract --slot design_review`.
