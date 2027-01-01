# Configuration

Every field of `.forger/workloop.config.json`.

## Fields

`.forger/workloop.config.json` (any field omitted falls back to the default):

| Field | Meaning |
|---|---|
| `repo` | If set, only tickets with this `repo` (or none) are worked here. `null` = no filter. |
| `harness` | The harness that runs the worker: `claude` (default), `opencode`, `codex` or `copilot`. |
| `sandbox` | Where workers run: `host` (default), a git worktree on this machine, or `docker`, one container per worker. See [adapters](adapters.md). |
| `sandbox_image` | The image of the `docker` sandbox when the repository's `.devcontainer/` names none. Forger ships no image; yours must meet the image contract, which `check sandbox` tests. Default none, and `docker` without any image refuses. See [adapters](adapters.md#the-docker-backend). |
| `sandbox_engine_image` | The image `run --detach` starts the engine in under the `docker` sandbox: the image contract plus the `docker` CLI. Default none, and `run --detach` under `docker` refuses without it. |
| `sandbox_limits` | `{ memory, cpus, pids, tmp }`, applied to each container of the `docker` sandbox: `memory` (swap is capped with it) and `tmp` (the size of `/tmp`) take a docker size such as `4g`, `cpus` a number of CPUs, `pids` the most processes. A run past its deadline has its container stopped and then removed, and the iteration log records both. A run the kernel killed for memory is an infrastructure error naming the limit, not a worker failure. Defaults are set in the engine's default config. |
| `worker` | `{ env, author }`. `worker.author` is `{ name, email }`, the author of the commits a worker makes in a container; with `credentials.github.source` `app` the bot account of the GitHub App is the author instead. Its default names no person and no account. `worker.env` is a list of variable names, beyond the built-in list, that a worker receives from the engine's environment, on the host and in a container; the value never goes in the config. Use it for a variable the project's gates need, such as a local database URL. Everything else of the engine's environment stays out of a worker (see [adapters](adapters.md#credentials-in-a-sandbox)). `worker.env` defaults to an empty list. |
| `credentials` | `{ github, model }`. `github` is `{ source, variable, read_variable, app_id_variable, app_key_variable }`: `source` `env` (default) reads the run's one GitHub token from `variable` (default `GH_TOKEN`) and the verifier's read-only token from `read_variable` (default `GH_READ_TOKEN`); `app` mints a GitHub App installation token per run, limited to the one repository, from the app id and private key in the two named variables. With `app`, the engine reads the App's name from GitHub once per process and treats the pull requests of that App as the loop's own. In a sandbox other than `host`, the worker then does not assign the issue to itself, because GitHub refuses an App as assignee. `model` maps a harness id to `api_key` or `subscription`, and the harness's adapter maps the kind to the variable its CLI reads (see [adapters](adapters.md#credentials-in-a-sandbox)); a harness with no entry receives every variable it can read. Credentials reach a sandbox only as environment variables, and their values are redacted from the logs. Default `env` and no `model` entries. |
| `allow_unguarded` | `true` lets `run` start with a harness that cannot refuse a tool call. Default `false`. |
| `worker_command` | Slash command the engine invokes per iteration. Default `forger:auto-ticket`. |
| `gates` | The quality-gate command; surfaced to the worker. |
| `base_branch` | Branch an iteration must land on. Merge verification checks HEAD against it. |
| `required_checks` | Check names, as the pull request lists them, that a merge needs. While one is not posted on the head or not finished, the checks read as pending. Name the CI's last job when it reports commit statuses job by job (see [engine](engine.md#required-checks)). Default none: only the posted checks count. |
| `models` | Role -> model id the agent adapter is given. Default `fast`, `standard` and `deep`. A project remaps a role here, and tickets, logs and docs keep naming the role. |
| `model_by_priority` | Role + USD budget per priority (`P0`, `default`, and any others). A tier naming something that is not a role is taken as a literal model id, so an older config keeps working. |
| `model_prices` | Model id -> `{input, output, cached_input}` in USD per million tokens (`cached_input` defaults to `input`). Lets the engine enforce the budget in a harness that reports tokens and not cost; a model with no price runs with no spend limit there (see [adapters](adapters.md)). Default none. |
| `verifier` | The tier the verifier runs on, as `{ model, budget }` like an entry of `model_by_priority`. Default none: the engine takes a tier other than the default worker tier, so the verifier does not share the worker's blind spots. See [ADR 0010](../adr/0010-an-independent-verifier-checks-acceptance-before-merge.md). |
| `effort_multiplier` | Budget multiplier by ticket `effort` (`small`/`medium`/`large`/...). |
| `parallelism` | How many workers the loop runs at once: a positive integer, default `1`. Above `1`, tickets run side by side in their own worktrees, as far as the scheduling rule says they are safe together. |
| `limits` | The bounds of a run and of the loop. Each key, with its unit and default, is under [Limits](#limits). |
| `paths` | Where the backlog, state, log, output dir, HALT file, engine lock, terminal-event file, verdicts directory, checks file, declined record, temporary checkouts (`paths.tmp`) and `process.md` live. `paths.declined` holds the worker's decline of its pick. `paths.checks` (default `.forger/checks.jsonl`) takes one JSON line per opinion per `check` run inside a worker, so a reader can measure what a rule costs; it is written under the loop's root. New verdicts are kept in the engine's own folder ([safety](safety.md#the-engine-verifies-and-merges)); `paths.verdicts` is where `measure` also reads records made before that. The checks file and the worktrees folder stay local, not committed; the dirty-tree check skips them. Default under `.forger/`. |
| `deps` | `{ cooldown_days, max_tickets, advisory_command, bot_logins }`. `cooldown_days` is how long a version must have been published before `deps --plan` takes it as a target: a whole number of `0` or more, default `7`. `max_tickets` is the most tickets one `deps --file` run files: a positive integer, default `5`. `advisory_command` is optional and unset by default: a command that prints, as JSON, a list with one `{"id", "package", "fixed"}` entry for each advisory that affects the project, `fixed` being the first version with the fix. The list decides, not the exit status; an answer of another shape fails the plan. Without it the plan says advisories are not measured. `bot_logins` lists the accounts whose pull requests are dependency bumps, default `["dependabot[bot]", "renovate[bot]"]`; `app/<name>` and `<name>[bot]` name the same bot. |
| `supervise` | `{ interval_seconds, max_restarts, digest_minutes, notify_command }`, read by `supervise`; the first two only by `supervise --repos`. `interval_seconds` is how often the loop's tick runs when no event wakes it: a positive integer, default `300`. After `max_restarts` engine starts by the supervisor with no merge between them it starts no more and queues `restart_limit`: a whole number of `0` or more, default `3`. `digest_minutes` is the least time between two digests of the items that are not urgent: a positive integer, default `60`. `notify_command` is optional and unset by default: the shell runs it in the repository with the text for the owner on its standard input, and ends it if it hangs. |
| `measures` | `{ repeated_min_seconds }`: in the cycle-time section of `report`, a command must run longer than this many seconds to count as a repeated check. A number of `0` or more, default `30`. |
| `criteria` | `{ subjective_words, max_count }`, read by `check ticket` and, for the words, by the engine before a pick. `subjective_words` adds to the built-in words that fail an acceptance criterion; default none. A ticket with more acceptance criteria than `max_count` gets a warning and is not refused: a positive integer, default `12`. See [tickets](../03-tickets.md). |
| `guards` | Path globs of the files that hold guarantees (thresholds, budgets, baselines, layout floors). `facts --guards` lists them. Unset, it holds the testing pack's coverage baseline, the ui pack's approved-baselines manifest and the structure pack's baseline, for the packs that are installed. |
| `local_only` | Paths that stay modified in a checkout without being the worker's doing (local settings, a work order). The dirty-tree check skips them and the engine's own files (`paths`); a directory covers what is under it. Default none. |
| `owners` | Accounts trusted beside the repository's owner. Their approval of an `owner reviews` ticket counts when `merge` checks it; see [managing the loop](../04-managing-the-loop.md). They may also [start work from an issue](engine.md#who-may-start-work-from-an-issue). Default none. |
| `intake` | `{ start_without_approval, daily_replies }`. `start_without_approval`: `true` (default) lets an issue that a trusted account opened start with no approval; `false` requires an approval for every issue. Read by [the start decision](engine.md#who-may-start-work-from-an-issue). `daily_replies`: the most replies [`intake`](commands.md) posts to people who are not trusted in one UTC day, default 10. |
| `model_names` | Model and vendor names `check docs` flags in prose, as whole words, case-insensitively. Default a list of common ones. |
| `flavour` | `"<name>"` or `"<name>@<version>"`: the flavour that picks a skill per slot (see [skill slots](skill-slots.md)). Default `default`: every slot uses its built-in step. |
| `skills` | Skill slot -> installed skill name, or `{ "file": "<path to SKILL.md>" }`. Wins over the flavour for the slots it names. Default none. |
| `state` | `{ home, branch, host_name }`. `home` is `local` (default: state and events sit in files beside the engine) or `branch` (they live on `branch` of the remote, default `forger-state`, and the engine holds a lease while it runs; ADR 0015). Move existing state with `migrate --state`; roll back by setting `home` back to `local`, nothing is deleted. `host_name` is optional: a short name that the lease shows for the machine, beside its random id. Everyone who can read the branch can read it ([safety](safety.md#what-the-state-branch-makes-public)). Other values are refused when the config loads. |
| `verify.setup` | A string: `verify.setup` is the shell command run in the verifier's copy before the model starts, to install dependencies. Unset, the install step of `gates` runs; when the gates name none, the frozen install for the lockfile at the root of the copy runs (`bun.lock` or `bun.lockb`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `uv.lock`, `Cargo.lock`). An empty string means no setup at all. The verdict record names the command that ran and its source (`configured`, `gates` or `lockfile`). When none of the three gives a command no setup runs: the verifier's prompt says so, `verify` warns on stderr, and a command that fails for a missing dependency is `cannot_tell` with `missing: infra`. Default unset. |
| `verify.ci_proves` | A list of `{"command": "npm run check", "checks": ["check"]}` entries: which CI checks prove a criterion command. A criterion that is only that command in backticks followed by "exits 0", "passes" or "succeeds" is recorded met when every named check succeeded on the pull request's exact head, and the verifier does not run it. A check is named as the pull request reports it (the job name, or the status context). When one is missing, pending, skipped or failed, the criterion is run as usual. When the config file is tracked, the entries are read from the base branch, so a pull request cannot add its own. Each entry needs a command and at least one check name. Default empty. |
| `verify.generated` | A list of globs for files nobody writes by hand. A changed file that matches, or that git reports as binary, is left out of the diff the verifier reads: it gets one line with the path and the size before and after. The verdict record (`summarised`), the `verify` output and the hand-over comment list those files. A changed screenshot the verifier opens is not listed. The gates and the checks still run on the whole tree. When the config file is tracked, the globs are read from the base branch. A configured list replaces the default; an empty list leaves only binary files summarised. Default: the lockfiles of the common package managers and the common raster image formats (not SVG). |
| `tracker` | `{ kind, label, ignore, loop_logins }`. `kind` is `github` (default: issues are the backlog), `local`, or `none` (both read `backlog.json`). `label` is the intake label, default `ready-for-agent`. `ignore` lists labels whose issues are not work, a trailing `*` matching a prefix (`["wayfinder:*"]`); default none. `loop_logins` lists other accounts whose pull requests are the loop's own, beside the account the loop runs as and the project's GitHub App (`credentials.github.source` `app`), such as the one it used before; list only accounts you trust the loop to verify and merge for; default none. `kind` `jira` reads a Jira project: `tracker.jira` holds `site`, `project`, and optionally `jql`, `statuses` (`started`, `review`, `done`), `priority`, `effort`, `blocks_link` and `cloud_id`; see [the tracker](tracker.md). |
| `release` | `{ files, changelog }`. `files` lists `{ path, key }`, JSON files with the key that holds the version; `pins` lists text files that name the release tag as `v<version>`, which `release --write` rewrites and `release --check` holds to the version; `changelog` is the changelog path, default `CHANGELOG.md`. Absent, releases are not configured; see [releases](release.md). |

## Limits

Each key of `limits`. A key you leave out keeps its default. Mind the units: the two pauses are in milliseconds.

| Key | Unit | Default | What it sets |
|---|---|---|---|
| `timeoutMinutes` | minutes | `45` | How long one run may take. |
| `killGraceSeconds` | seconds | `30` | The time from SIGTERM to SIGKILL when a run times out or the loop stops. |
| `maxConsecutiveFailures` | runs | `3` | Failed runs in a row that halt the loop. |
| `pauseBetweenIterations` | milliseconds | `5000` | The pause before the next run. |
| `pauseAfterFailure` | milliseconds | `10000` | The pause after a failed run. |
| `maxStallIterations` | runs | `5` | Runs in a row with no merge that halt the loop. |
| `maxVerifyRounds` | refusals | `2` | How many times the engine may refuse a pull request before the ticket goes to the owner. |
| `maxConsecutiveDeclines` | picks | `3` | Declined picks in a row that halt the loop. |
| `maxSetAside` | tickets | `3` | Tickets set aside for a shared cause, in a row with no merge into the base between them, that halt the loop. |
| `engineChangedWaitSeconds` | seconds | `180` | How long `verify` and `merge` wait for the engine's uncommitted changes to go before they refuse. |
| `networkGitTimeoutSeconds` | seconds | `120` | How long a git command that talks to a remote (`fetch`, `ls-remote`, `push`, `pull`, `clone`) may run. Past it, the command and its processes are ended and it is tried once more, then it counts as failed. Other git commands have no limit. |

`limits.dailyBudget` has no default. It is the most the agent runs may cost in one
UTC day, in USD. At the limit the engine starts no new ticket until the next day;
see [the daily spending limit](engine.md#the-daily-spending-limit).

## Budgets

`.forger/budgets.json` holds `budgets`, a list that `check budgets` reads.

| Key | What it sets |
|---|---|
| `name` | The name the number is recorded under in `.forger/budgets-baseline.json`. |
| `command` | A command that prints one number on its last line. In a set, it prints one `key number` line per member it measured. |
| `direction` | `down` when smaller is better, `up` when larger is. |
| `members` | Optional. Makes the budget a set: a command that prints one member key per line, read from the source. The record holds `<name>/<key>` per member and `<name>/total`. See [`check budgets`](commands.md#check-tests-coverage-and-budgets). |

## Engine version

`.forger/engine-version` is a committed file that holds one release tag, such as `v1.2.3`. The project then runs that version of the engine. With no file, it runs the shared engine. See [install](install.md#one-engine-version-per-project).

## Structure

`.forger/structure.json` comes with the structure pack, and an unknown key or a wrong type is refused by name. `.forger/ci.json` comes with the ci pack and follows the same rule: `provider` (`auto` or the name of the provider that runs the pull request checks) and `ignore` (globs of files the ci check skips).
What each rule is for is in the pack's `structure.md`; see also [structure](../09-structure.md).

| Key | What it sets |
|---|---|
| `source_extensions`, `ignore` | Which files are measured. |
| `test_patterns` | Which of them are tests. |
| `folder_limit`, `prefix_cluster`, `frozen`, `entry_files` | The folder and naming rules. |
| `server_guards`, `client_markers`, `boundaries`, `cycles` | The import rules. |
| `review` | `{ every_merged, warnings_over, document }`: when the loop files a structure review, and where the review writes. `0` turns a trigger off. `document` is a file path from the repository root, default `docs/review-code-structure.md`. The review ticket names this path and the engine reads the drafted tickets from it. |
| `file_length_indicator` | `{ source, tests }`, in lines, each a whole number of at least `1`. Default `300` and `600`. A longer file is a warning, never a failure. |
| `file_length_exempt` | A list of `{ glob, reason }` for files that are rightly long; an entry with no reason is refused. Default none. |

## UI

`.forger/ui.json` comes with the ui pack. The [`ui` opinions](../../plugins/forger/packs/ui/files/ui.md) explain its keys. The optional `direction` names the design direction file, as a path inside the repository; `check ui` reads it for `ui.direction`, and the worker of a ticket labelled `ui` is told to read it.

## Credentials

```json
{
  "credentials": {
    "github": {"source": "app"},
    "model": {"claude": "subscription"}
  }
}
```

The kind for a harness is `api_key` or `subscription`; `setup --credential` writes it.
A subscription run is bounded by the plan's own usage limits, not by the budget cap.
