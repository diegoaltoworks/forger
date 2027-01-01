# checks/workflows

`check ci` finds the CI faults that a command can decide: runtime versions that disagree, caches that are never replaced, and work that is done twice.

It reads version files, workflow steps, install scripts and Dockerfiles for runtime versions.
It compares each version with the version file. With no version file, it takes the version that most places name.
With no baseline every finding is a warning. A baseline records the current findings, and any other finding fails.
A provider the reader cannot read is a gap, never a pass.

## Files

- `config.ts` - the shape, defaults and parser of `ci.json`. Pure.
- `reader.ts` - the one reader of GitHub workflows: events, jobs, steps and caches. Pure.
- `versions.ts` - the places that name a runtime version. Pure.
- `rules.ts` - the runtime and cache checks, the opinion ids and the finding shape. Pure.
- `repeats.ts` - the checks for a job or a suite that runs twice. Pure.
- `test-project.ts` - the throwaway project the tests run over.
- `baseline.ts` - the ratchet. Pure.
- `run.ts` - lists and reads the files, the config and the baseline. Touches the world.

## Entry point

`index.ts`.

## May import

The core: `../waivers`, `../gaps`, `../files`, `decisions/`, `guards/`, `config`, `ports`, `tracker`.
