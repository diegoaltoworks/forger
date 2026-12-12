# Plan: the supervisor

## Goal

A loop that is left alone keeps going: a process with no AI in it starts and restarts engines, recovers what is checkable and tells the owner the rest. The decisions are in [ADR 0024](../adr/0024-the-supervisor-is-a-process-and-the-manager-is-a-session.md).

## In scope

- The terms, the decision record and the product brief.
- The approval table with a role for each of the manager and the supervisor.
- The supervisor process and what the ADR lets it do.

## Out of scope

A session for judgement, deploys, and releases from a rule ([#577](https://github.com/diegoaltoworks/forger/issues/577)).

## Build order

Each ticket is blocked by the one before it. The work is part of [#575](https://github.com/diegoaltoworks/forger/issues/575).

1. [#590](https://github.com/diegoaltoworks/forger/issues/590): the terms, the decision record and the product brief.
2. [#591](https://github.com/diegoaltoworks/forger/issues/591): the approval table has two roles.
3. [#592](https://github.com/diegoaltoworks/forger/issues/592): one tick that decides and acts for each loop.
4. [#593](https://github.com/diegoaltoworks/forger/issues/593): a long-running supervisor with a lease per loop and a restart guard.
5. [#594](https://github.com/diegoaltoworks/forger/issues/594): telling the owner.
6. [#595](https://github.com/diegoaltoworks/forger/issues/595): a printed service definition, the manager attaching, the guide.

## Open questions and blockers

The later questions are in [#577](https://github.com/diegoaltoworks/forger/issues/577).
