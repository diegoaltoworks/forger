# dependency-merge

The workflow that merges a dependency bot's pull request once CI is green, and
what decides whether a project has it.

## Files

- `dependency-merge.ts` - finds the bots a project configures. Finds the
  workflows that run on pull requests. Renders the workflow file for the
  project. Lists the workflows an existing file waits for. Reads files; writes
  nothing.

`setup` and `setup --upgrade` (in `packs`) write the file, and `check safety` (in
`checks`) reports its absence.

## Entry point

`index.ts`.

## May import

`config` and `tracker`.
