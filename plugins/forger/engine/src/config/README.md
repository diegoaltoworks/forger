# config

`.forger/workloop.config.json`: its defaults, the merge of a project's values
over them, and the model roles.

## Files

- `config.ts` - `mergeConfig` and the defaults are pure, and validate the
  `state` section. `loadConfig` reads the file and resolves its paths.
- `label-match.ts` - whether a label matches a `tracker.ignore` pattern. Pure.
- `workspaces.ts` - `readWorkspaces`: the folders of the workspace packages, from
  `package.json` and `pnpm-workspace.yaml`, and the patterns it did not expand.
- `ci-proves.ts` - the shape of a `verify.ci_proves` entry and its validation.
  Pure.
- `verify-generated.ts` - the default of `verify.generated` and its validation.
  Pure.
- `layout.ts` - the only file that names forger's folder. It finds which layout
  a project has (`.forger/`, or the legacy one until `migrate`). It also maps
  logical paths to physical paths for every other folder. It also names the
  hook file of each harness.
- `home.ts` - `homeOf`, pure: which of main, state, tracker or local each forger
  file belongs to (ADR 0015). A path the table does not name throws.
- `tracker-questions.ts` - one pure function for each question about the
  tracker kind. Where the Backlog is. Whether the verify status goes to the
  code host. How a pull request names its ticket. Each is a `switch` with no
  default branch.

## Entry point

`index.ts`.

## May import

Nothing outside the folder.

- `jira-settings.ts` - the settings of the tracker kind `jira` and their defaults. Pure.
