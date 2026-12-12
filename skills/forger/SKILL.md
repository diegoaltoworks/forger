---
name: forger
description: Installs forger, the unattended development loop, into the current repository.
---

# Install forger

Follow the steps in order. Run each command and check what it printed before the next step.

## What this writes

- One folder in the user's home: `~/.forger/engine`, a shallow clone of forger at release tag `v0.4.0`.
- One link, named `forger`, in `~/.local/bin` (made by `link`, when the tagged engine has that command).
- What `forger setup` prints: it lists every file it writes into the current repository as `written` or `kept`.

Tell the owner this before step 2.

## Steps

1. Check the tools. Run `bun --version` and `git --version`. Both must print a version. When one is missing, name it, point at https://bun.sh or the system's git package, and stop.
2. Check for a plugin install first. When this session's harness has installed forger as a plugin already (the harness's plugin list shows `forger`), say so and stop: the plugin's commands are the install.
3. Fetch the engine at the tag above.
   - When `~/.forger/engine` does not exist, run `git clone --depth 1 --branch v0.4.0 https://github.com/diegoaltoworks/forger ~/.forger/engine`.
   - When it exists, run `git -C ~/.forger/engine describe --tags --exact-match`. When it prints `v0.4.0`, keep the folder. When it prints another tag, say which one and stop: `/forger:update` and the update guide own a change of version. Never delete or move the folder.
4. Put the launcher on the path, run through the long path of the fetched engine: `bun ~/.forger/engine/plugins/forger/bin/work.ts link`. Expect it to say it linked `forger` and whether `~/.local/bin` is on `PATH`. When it prints a line to add to the shell profile, show it to the owner; do not edit the profile. When the engine answers that it does not know `link` (the tagged release has no launcher), say so, skip this step and tell the owner the launcher arrives with a later release; step 5 then uses the long path.
5. Set up the current repository with `<harness>` as the id of the harness this session runs in (`bun ~/.forger/engine/plugins/forger/bin/work.ts setup --help` lists the ids). When step 4 linked the launcher, run `forger setup --harness <harness>`; otherwise run `bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness <harness>`. Show its output to the owner.
6. Tell the owner what to type next, from `docs/getting-started.md` in the engine folder. A harness that takes colon commands uses `/forger:plan`, then `/forger:work`. The others use `/forger-plan`, then `/forger-work`, with a `$` instead of the `/` where the harness's skills start with `$`. Restart the harness first when it lists commands only at start.
