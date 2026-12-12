# The supervisor is a process and the manager is a session

Status: Accepted

The owner agreed these decisions.

Amended: the session is the primary way in, and the supervisor is its hands that outlive it. A manager starts the supervisor, detached, when none holds the loops it manages.

## Context

One word named the interactive session that works with the owner. A loop left alone also needs something that stays alive when no session does, and that follows its events with no judgement. Both cannot be the supervisor. Records written before this one say supervisor where they mean the session.

## Decision

- The process is the supervisor and the session is the manager.
- There is no AI in the supervisor.
- One supervisor serves a machine, given a list of repository paths. One supervisor serves a loop at a time, by a lease.
- Forger installs nothing to keep it alive. It prints a service definition, and a single-tick mode exists for a host that schedules it.
- Alone, the supervisor may start an engine when ready tickets exist and none is alive, restart one that died without a halt, and run `recover` on a halt whose recovery is known and checkable. Everything else it queues for the owner. It never clears any other halt and never touches the run budget.
- The approval table has two roles.
- Its settings are in each repository's config. There is no machine-level file.
- It tells the owner through the status issue and one configured command: at once for a halt, a timeout or an engine that will not start, and the rest as a digest that is the report's waiting-on-the-owner section. It never tells the same item twice, and remembers what it told as an event.
- After a configured number of restarts with no merge between them it stops restarting that loop and tells the owner.
- The session is the primary way in.
- A manager starts the supervisor, detached, when none holds the loops it manages: one for all of them, never one for each repository. The supervisor then starts the engines.
- While a supervisor is alive, a manager session attaches and starts no engine itself.
- Installing the supervisor as a service stays the owner's choice, for surviving a restart of the machine.
- A session for judgement, deploys, and releases from a rule are later questions ([#577](https://github.com/diegoaltoworks/forger/issues/577)).

## Consequences

- Command, option, config key, event, folder and file names that say supervisor keep their names, including those that serve the manager session.
- The build order is in [the supervisor plan](../archive/plan-supervisor.md).
