---
name: forger-setup
description: Sets up forger in the current repository with the engine the install skill fetched.
---

# Set up forger in this repository

Follow the steps in order. This skill fetches nothing.

## Steps

1. Check that `~/.forger/engine` exists. When it does not, say that forger is not installed on this machine, name the `forger-install` skill, and stop. When it exists, run `bun ~/.forger/engine/plugins/forger/bin/work.ts install` first if the engine's version is older than the forger plugin the harness lists (the plugin's version is in its listing, the engine's is printed by `bun ~/.forger/engine/plugins/forger/bin/work.ts version`); it brings both to one version. Show its table to the owner.
2. Set up the current repository with `<harness>` as the id of the harness this session runs in (`bun ~/.forger/engine/plugins/forger/bin/work.ts setup --help` lists the ids). When `forger` is on the path, run `forger setup --harness <harness>`; otherwise run `bun ~/.forger/engine/plugins/forger/bin/work.ts setup --harness <harness>`. It lists every file it writes into the repository as `written` or `kept`. Show its output to the owner.
3. Tell the owner what to type next, from `docs/getting-started.md` in the engine folder. A harness that takes colon commands uses `/forger:plan`, then `/forger:work`. The others use `/forger-plan`, then `/forger-work`, with a `$` instead of the `/` where the harness's skills start with `$`. Restart the harness first when it lists commands only at start.
