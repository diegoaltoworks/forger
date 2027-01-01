---
name: forger-install
description: Installs or updates forger on this machine with one command. Writes nothing into a repository.
---

# Install or update forger on this machine

Install and update are the same command, `forger install`, which the engine runs. Follow the steps in order. Run each command and check what it printed before the next step.

## What this writes

- One folder in the user's home: `~/.forger/engine`, a shallow clone of forger at a release tag.
- One link, named `forger`, in `~/.local/bin`.
- In a harness that carries commands in a plugin, the forger plugin, installed or updated with the harness's own plugin commands.
- A list of set-up repositories in `~/.forger/projects.json`, written by setup, not by this skill.

Nothing is written into a repository, and no shell profile or harness settings file is edited. Tell the owner all of this before step 3.

## Steps

1. Check the tools. Run `bun --version` and `git --version`. Both must print a version. When one is missing, name it, point at https://bun.sh or the system's git package, and stop.
2. When `~/.forger/engine` does not exist yet, fetch the engine once so there is a command to run: `git clone --depth 1 --branch v0.9.0 https://github.com/diegoaltoworks/forger ~/.forger/engine`. Then compare the fetched commit with the release tag as the host reports it. Run `git -C ~/.forger/engine rev-parse HEAD`, then `git ls-remote https://github.com/diegoaltoworks/forger refs/tags/v0.9.0 'refs/tags/v0.9.0^{}'`. The commit of the tag is the `^{}` line when there is one, else the one line printed. When the tag is not found, or the two commits differ, say so and stop: install nothing, and tell the owner the tag may have been moved. Never delete or move the folder.
3. Run `bun ~/.forger/engine/plugins/forger/bin/work.ts install` and show its table to the owner. It moves the engine to the latest release, links the launcher, brings the harness's plugin to the same version, and says what is still to do. When it refuses because a loop's engine runs from the engine folder, relay the loop it names, then, from inside this repository, run `... work.ts install --restart --dry-run` with the same engine path. When it reports `blocked`, relay it and stop. Otherwise show the steps and ask the owner once; on yes, run `... work.ts install --restart`, which pauses this project's loop only, moves the engine and starts it again. Never add `--all` and never touch another project's loop; `--all` is for the owner to run. When the engine does not know `--restart`, relay the `halt --wait` the refusal asks for and stop. When its table lists a line to add to a shell profile or to set for the harness's sessions, show it to the owner; do not edit the profile.
4. Tell the owner what to do next: restart the harness (a plugin's commands appear only after a restart), then open a session in the project to set up and run the setup skill there (`/forger-setup`, or `$forger-setup` in a harness whose skills start with `$`). In a harness with a plugin, `/forger:plan` and `/forger:work` exist after that restart.
