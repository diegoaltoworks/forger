# The engine verifies and merges after the worker exits

Status: Accepted

## Context

ADR 0010 gave the judgement of a pull request to an independent verifier, and left the worker to start it and to run the merge. The worker therefore ran the command that judged its own work, in its own checkout, with the gates its own branch could change. It wrote the verdict record into a folder it could also edit, and it held a token that can set the required status. The hook refused the plain forms of these. A hook is a guard against mistakes and not a wall.

## Decision

A worker's job ends at "pull request open and gates green". The engine starts the verifier, records the verdict and merges, after the worker exits and from the engine's own checkout. We chose this over more hook rules, because a step the worker never runs needs no rule about how it runs it.

| The worker did | Now |
|---|---|
| Ran `verify` and `merge` | The engine runs both after the run. Both refuse a worker. |
| Supplied the gates and the setup command with its branch | They are read from the base branch's config. A pull request that targets another branch is refused. |
| Wrote the verdict under the repository | The engine writes it to its own folder outside every checkout and seals it. `merge` refuses a record the engine did not seal. |
| Fixed a refused pull request in the same run | The refusal is a fix round. The ticket's next worker starts on the same pull request with the reason, up to `limits.maxVerifyRounds`; then the ticket goes to the owner. |
| Waited for CI | Unfinished CI is no failure and no round. A later iteration finishes the pull request with no worker. |

What stays: the verifier is a fresh session that never sees the worker's claims (ADR 0010). The manager and the owner run `verify --pr` and `merge --pr` by hand as before. The loop never merges an `owner reviews` ticket.

For the strongest form the owner configures two things:

1. A GitHub App as the source of the GitHub token. The engine then posts `forger/verify` as the app, `setup` binds the required check to the app, and a worker's token cannot write a status.
2. The `docker` sandbox, so the engine's folder and the app's private key are not where the worker runs.

## Consequences

- A change in a pull request to the gates or to the verdict rules takes effect only after it merges.
- A fix after a refusal costs a new worker session, which starts cold.
- Without the app, any holder of a token that writes commit statuses can set the check. `status` and the safety reference say so.
- Without the container, a program of the same system user that the hook cannot see into can read the key and seal a record.
- A verdict belongs to one machine. A pull request verified on another machine, or before this decision, is verified again before the loop merges it.
