# checks

`check`: every check the installed packs declare, with waivers applied, as one
report. Each check is its own folder with pure rules beside a thin file that
reads the tree and hands it to them.

## Files

- `checks.ts` - the umbrella check and its report. Reads the lock and waivers.
- `drafts/` - `check drafts <file>`, run on one document and not by the umbrella check; see its README.
- `waivers.ts` - findings, waivers and path globs, shared by every check. Pure.
- `merge-base.ts` - where a branch left the base, for the checks that diff against it.
- `gaps.ts` - coverage gaps (a check that could not measure something) and the
  modality-to-severity mapping. Pure.
- `files.ts` - the files a check scans: tracked, and untracked but not ignored.
  The local gates see an unstaged file before it is committed.
- `check tracker` comes from the base pack; its lines come from `tracker/jira/site-check.ts`.
- `ci.ts` - the CI job summary and the workflow the loop's CI runs. Pure.
- `record/` - the per-opinion records of a `check` run inside a worker, appended
  to `paths.checks`. The records are pure; the append is the only I/O.
- `budgets/`, `delivery/`, `commands/`, `models/`, `docs/`, `arch/`, `decisions/` - one check each.
- `guards/`, `hooks/`, `journeys/`, `safety/`, `spec/`, `structure/`, `testing/`, `ui/`, `workflows/` (`check ci`) - one check each.
  Each folder's README says more.

## Entry point

`index.ts`: the umbrella check and every single check. A check folder may
import `../waivers`, `../files` and `../merge-base` directly; every other folder goes through `index.ts`.

## May import

The core: `config`, `hooks`, `packs`, `ports`, `tracker`, `ui`.
