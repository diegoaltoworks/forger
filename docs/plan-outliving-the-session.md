# Plan: a loop that outlives its session, and updates on one word

## Goal

A detached supervisor or engine keeps running when the session that started it ends, on every host. The owner moves a running loop to a new forger release with one command.

## In scope

- `supervise --detach` and `run --continuous --detach` start in a systemd scope of their own where the user manager allows it, and in a new session elsewhere ([#950](https://github.com/diegoaltoworks/forger/issues/950)).
- `orient` and `status` warn when the supervisor shares the scope of the session that asks ([#951](https://github.com/diegoaltoworks/forger/issues/951)).
- `forger install --restart` pauses the loops, updates forger and starts them again. It outlives the session that asked for it and can be resumed, and `/forger:update` runs it ([#952](https://github.com/diegoaltoworks/forger/issues/952)).

The reasons for each choice are under Decisions on its issue.

## Out of scope

- Restarting a detached supervisor that fails, or after a restart of the machine: `supervise --install` does that.
- The start under the docker sandbox, and macOS, which keep what they do today.
- An update that the supervisor starts by itself. The owner takes a version when they choose to.

## Build order

1. #950. The other two depend on it.
2. #951 and #952, in either order.

## Open questions and blockers

None.
