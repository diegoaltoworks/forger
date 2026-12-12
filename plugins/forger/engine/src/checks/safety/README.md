# checks/safety

`check safety`: an added secret, a stored-shape change with no test, or a
failing dependency audit is a finding; no audit command is a gap. A lockfile
change with no reason warns, or fails when the config says so.

A diff on a `sensitive_paths` glob with no threat note in the pull request body
is a finding.

## Files

- `safety.ts` - the rules over a parsed diff. Pure.
- `lockfile.ts` - the lockfile rule over the changed paths and the reason. Pure.
- `threat-note.ts` - the threat-note rule over the changed paths and the pull
  request body. Pure.
- `safety-check.ts` - reads the diff, `.forger/safety.json` and, when a lockfile
  changed, the ticket's labels and the pull request body. Touches the world.

## Entry point

`index.ts`.

## May import

The core: `../waivers`, `decisions/`, `config`, `ports`.
