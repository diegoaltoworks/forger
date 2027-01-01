# checks/ui

`check ui` finds a branch that changes UI files without updating their
screenshots (`ui.evidence`). It also finds raw colour literals (`ui.tokens`)
and drifted captures (`ui.baselines`). It fails a design direction file that
disagrees with the tokens or fails contrast (`ui.direction`).
The `check a11y` audit (`ui.a11y`) runs axe on the
served app, by name and in the umbrella `check`.

## Files

- `ui.ts` - the rule over a parsed diff. Pure.
- `tokens.ts` - finds colour literals in file contents, comments blanked. Pure.
- `direction.ts` - `ui.direction`: reads DESIGN.md, compares its colours with the token files and computes the contrast of its text pairs. Pure.
- `a11y.ts` - maps axe results to findings; serious and critical block. Pure.
- `keyboard.ts` - maps a Tab walk to findings: a focus trap, an
  unreachable control, a focus that does not show. Pure.
- `baseline-check.ts` - compares every approved capture with its baseline image and writes the diff image beside a changed one.
- `states-check.ts` - `check ui --states`: serves the app and loads every
  named state through the `AppServer` and `Screenshotter` ports. It maps
  failed assertions to findings.
- `ui-check.ts` - reads `.forger/ui.json`, the branch's diff against its
  merge-base and the UI files. Touches the world.
- `a11y-check.ts` - serves the app and stops it. It audits every route x
  viewport x theme. It also walks the keyboard through every route x
  viewport. Both go through the `AppServer` and `AccessibilityAuditor`
  ports. In the umbrella `check` an unavailable environment becomes a gap.

## Entry point

`index.ts`.

## May import

The core: `../waivers`, `decisions/`, `ui/`, `config`, `ports`.
