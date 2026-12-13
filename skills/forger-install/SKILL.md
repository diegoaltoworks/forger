---
name: forger-install
description: Installs the forger engine on this machine, once. Writes nothing into a repository.
---

# Install forger on this machine

Follow the steps in order. Run each command and check what it printed before the next step.

## What this writes

- One folder in the user's home: `~/.forger/engine`, a shallow clone of forger at release tag `v0.4.0`.
- One link, named `forger`, in `~/.local/bin` (made by `link`, when the tagged engine has that command).
- In a harness that carries commands in a plugin, the forger plugin, installed with the harness's own plugin commands, so the plan and work commands exist in a session. It is the only copy of the commands there: setup writes none into a repository for that harness.

Nothing is written into a repository. Tell the owner all of this, and where each part goes, before step 3.

## Steps

1. Check the tools. Run `bun --version` and `git --version`. Both must print a version. When one is missing, name it, point at https://bun.sh or the system's git package, and stop.
2. Check for a plugin install first. When this session's harness has installed forger as a plugin already (the harness's plugin list shows `forger`), say so and go on to step 3 without installing the plugin again.
3. Fetch the engine at the tag above.
   - When `~/.forger/engine` does not exist, run `git clone --depth 1 --branch v0.4.0 https://github.com/diegoaltoworks/forger ~/.forger/engine`.
   - When it exists, run `git -C ~/.forger/engine describe --tags --exact-match`. When it prints `v0.4.0`, keep the folder. When it prints another tag, say which one and stop: `/forger:update` and the update guide own a change of version. Never delete or move the folder.
   - Compare the fetched commit with the release tag as the host reports it. Run `git -C ~/.forger/engine rev-parse HEAD`, then `git ls-remote https://github.com/diegoaltoworks/forger refs/tags/v0.4.0 'refs/tags/v0.4.0^{}'`. The commit of the tag is the `^{}` line when there is one, else the one line printed. When the tag is not found, or the two commits differ, say so and stop before step 4: link nothing, install nothing, and tell the owner the tag may have been moved. Never delete or move the folder.
4. In a harness that carries commands in a plugin and does not list `forger` yet, install the plugin with the harness's own commands, after the owner has been told as above: read its install commands from the plugin section under the harness's name in `~/.forger/engine/docs/reference/install.md`, and run them. Edit no shell profile and no harness settings file by hand. A harness that writes its commands into the repository has no plugin to install: skip this step.
5. Put the launcher on the path, run through the long path of the fetched engine: `bun ~/.forger/engine/plugins/forger/bin/work.ts link`. Expect it to say it linked `forger` and whether `~/.local/bin` is on `PATH`. When it prints a line to add to the shell profile, show it to the owner; do not edit the profile. When the engine answers that it does not know `link` (the tagged release has no launcher), say so, skip this step and tell the owner the launcher arrives with a later release.
6. Tell the owner what to do next: restart the harness (a plugin's commands appear only after a restart), then open a session in the project to set up and run the setup skill there (`/forger-setup`, or `$forger-setup` in a harness whose skills start with `$`). In a harness with a plugin, `/forger:plan` and `/forger:work` exist after that restart.
