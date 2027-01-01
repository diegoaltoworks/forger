---
name: forger-setup
description: Sets up forger in the current repository with the engine the install skill fetched.
---

# Set up forger in this repository

Follow the steps in order. This skill fetches nothing.

## Steps

1. Check that `~/.forger/engine` exists. When it does not, say that forger is not installed on this machine, name the `forger-install` skill, and stop. When it exists, run `bun ~/.forger/engine/plugins/forger/bin/work.ts install` first if the engine's version is older than the forger plugin the harness lists (the plugin's version is in its listing, the engine's is printed by `bun ~/.forger/engine/plugins/forger/bin/work.ts version`); it brings both to one version. Show its table to the owner.
2. Run every command below as `forger <command>` when `forger` is on the path, else as `bun ~/.forger/engine/plugins/forger/bin/work.ts <command>`.
3. Switch to a branch. Setup refuses on the base branch. When the current branch is the base branch, run `git switch -c forger-setup` and tell the owner.
4. Ask the owner, and wait for the answers. Recommend an answer to each question.
   - The gates: the command that must pass before a merge. Propose one from the repository's scripts or its CI config. Do not assume npm.
   - The base branch: propose the remote's default branch.
   - The tracker: `github` when `origin` is a GitHub remote and `gh` is authenticated, else `local`. Use `jira` only when the owner names a Jira site and project.
   - The packs: `base` and `structure` are the default. `packs --detect --json` lists the packs that the repository's own facts call for. Offer each one and say why.
   - The skill flavour: `skills --presets --json` lists the flavours whose skills are installed. When the list is empty, ask nothing.
5. Set up the repository and pass the answers. `<harness>` is the id of the harness this session runs in (`setup --help` lists the ids):

   ```
   bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness <harness> --gates "<gates>" --base-branch "<branch>" --tracker <kind> --packs "base,structure,<chosen>"
   ```

   - `--packs` replaces the default list, so name every pack the owner wants.
   - For a chosen flavour, add `--flavour <name>`. For Jira, add `--jira-site <url> --jira-project <key>`.
   - In a repository with no source file, setup copies a starter with its own gates. Leave out `--gates`, unless the owner names a command.

   Setup lists every file it writes into the repository as `written` or `kept`. It keeps an existing file, so an answer does not change a config that exists. Show its output to the owner.
6. If setup printed a `coverage` line, set the first baseline before the commit: run the tests with coverage, then `forger check coverage --update`. Without a baseline the gates fail. If the tracker is `local`, delete `example_ticket` from `.forger/backlog.json`: the loop builds every ticket in that file.
7. Tell the owner to review what setup wrote, commit it, open a pull request and merge the pull request. Workers build from the remote base branch.
8. Tell the owner what to type after the merge, from `docs/getting-started.md` in the engine folder. A harness that takes colon commands uses `/forger:plan`, then `/forger:work`. The others use `/forger-plan`, then `/forger-work`, with a `$` instead of the `/` where the harness's skills start with `$`. Restart the harness first when it lists commands only at start.
