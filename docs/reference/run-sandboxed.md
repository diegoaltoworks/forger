# Run sandboxed

A worker runs on the host by default. The sandbox is opt-in: you choose it, and nothing changes until you do. In a sandbox, each worker runs in its own container. It cannot read your other repositories or your home folder ([ADR 0019](../adr/0019-workers-run-in-a-sandbox-behind-an-adapter.md)).

The image is yours. Forger publishes none. It gives you samples to copy and a command that tests your image.

## 1. Choose a sample

The samples are in [`examples/sandbox/`](../../examples/sandbox/README.md).

- **The devcontainer.** Copy `examples/sandbox/devcontainer/.devcontainer/` to the root of your repository. Forger uses it, and so does your editor. This is the recommended path.
- **A Dockerfile.** Use `node/` or `python/` when you do not want a devcontainer.

## 2. Build it

For a Dockerfile sample:

```sh
docker build -t my-worker -f examples/sandbox/node/Dockerfile examples/sandbox/node
```

A devcontainer needs no build step here: forger builds it from the repository.

## 3. Set the sandbox and the image

```sh
forger setup --sandbox docker
```

Setup records `sandbox: docker` and checks that the Docker API answers. For a Dockerfile image, also set `sandbox_image` in `.forger/workloop.config.json`:

```json
{"sandbox": "docker", "sandbox_image": "my-worker"}
```

## 4. Choose a credential

Pass `--credential api_key` or `--credential subscription` to setup. For a subscription, setup says how to make a token for headless use. Put the credential in the environment that starts the run. The [adapters reference](adapters.md#credentials-in-a-sandbox) lists the variables for each harness.

## 5. Test the image

```sh
forger check sandbox
```

It prints one line for each item of the contract and exits 0 only when all pass. A line that starts with `missing` says how to repair the image. The check starts the container with the same user, volumes, folders and limits as a real run.

An image must give its user these folders to write:

- `/work`, where forger clones the repository.
- `/cache/bun`, `/cache/uv` and `/cache/npm`, where forger mounts the cache volumes.
- The home folder, where forger writes git's settings.

The samples prepare them. For your own image, add this before the `USER` instruction, with the name of your user:

```dockerfile
RUN mkdir -p /work /cache/bun /cache/uv /cache/npm \
 && chown worker /work /cache/bun /cache/uv /cache/npm
```

`check sandbox` also warns when the GitHub token a worker would receive is the one from your own environment: that token carries all your rights. Give the worker a fine-grained token limited to the repository, or set `credentials.github.source` to `app`. The loop then merges the pull requests of that App as its own; `tracker.loop_logins` needs no entry for it.

## What the container is given

A worker's container drops every Linux capability and cannot gain privileges. It runs as the image's own user, so the image should end with a `USER` that is not root, as the samples do. The package caches are volumes shared by the workers of one repository. The read-only run that verifies a pull request has volumes of its own, so nothing a worker leaves in a cache is installed there.

## Who the commits are from

With `credentials.github.source` set to `app`, a worker commits as the bot account of the GitHub App. Otherwise it commits with `worker.author` from the config:

```json
{"worker": {"author": {"name": "acme worker", "email": "worker@example.com"}}}
```

With neither, the author is a neutral name that belongs to no person and no account.

## 6. Run

```sh
forger run
```

That runs one iteration in this terminal. For an unattended engine add `--continuous --detach`: a background job of a shell or agent session is not enough, because it is signalled when the session ends. The command says whether the engine got a systemd scope of its own or a new session.

To start the engine itself in a container, set `sandbox_engine_image` to an image built from `examples/sandbox/engine/Dockerfile`, then run:

```sh
forger run --continuous --detach
```

Without `sandbox_engine_image`, the start is refused and the message names the field.
