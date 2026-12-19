# Safety opinions

What the safety pack holds, and why. A rule marked "check" is enforced by
`check safety`; the rest are judgement, kept by whoever writes the code.

## No secrets in the repo (check: safety.secrets)

A committed secret is leaked for good: history, forks and caches keep it after
the file is fixed. `check safety` reads the lines the branch adds, plus untracked
files, and matches them against the shapes of known credentials (private keys,
cloud and source-host tokens, payment and AI-service keys). An added `.env` file
fails too; `.env.example` and its sample and template variants are meant to be
committed. The finding names the file, line and pattern and never prints the
match, so the report itself does not spread the secret. A leaked secret is
rotated first and removed second.

## Stored data is carried forward (check: safety.data-forward)

Data in production is sacred. A change to a stored shape must carry every
stored record forward, and the proof is a test. `.forger/safety.json` lists the
`migration_paths` that define stored shapes and the `data_test_paths` where the
proof lives; a diff that touches the first without touching the second fails.
Rewrite both lists to match your tree. Prefer expand, migrate, contract over one
step that changes a shape in place.

## Dependencies are audited (check: safety.dependency-audit)

A dependency with a known vulnerability is a risk the project inherits.
`.forger/safety.json` may name an `audit_command`, the project's own audit; the
flags on that command choose the severity it fails at. `check safety` runs it
and a non-zero exit is one finding carrying the end of the output. A command
that cannot start is a finding too, never a pass. With no `audit_command` the
check reads `unmeasured`: it informs, it does not fail. The audit needs the
network, so it runs in `check`, not in unit tests. Examples:

- npm: `"audit_command": "npm audit --audit-level=high"`
- Python: `"audit_command": "pip-audit"`

## A lockfile change has a reason (check: safety.lockfile-change)

A loose range and a fresh install can move a version nobody chose. A change that
adds, edits or deletes a lockfile is a finding unless the ticket of the branch
carries the `dependencies` label, or the pull request body has a line that starts
with `Lockfile:` and says why. It warns by default; set `"lockfile_change":
"fail"` in `.forger/safety.json` once you know how often it fires. Before the
pull request exists there is no body to read, so with `fail` only the label
passes the check until the pull request is open.

## A dependency bot's pull request merges on green CI (check: safety.dependency-merge)

The base branch requires `forger/verify`, which only the engine posts, so a
dependency bot's pull request could never merge without a person. On a GitHub
tracker, `setup` writes `.github/workflows/dependency-merge.yml` for the project.
It runs after every workflow that runs on pull requests, acts only on a pull
request from the bot (and Renovate's, when it is configured) in this repository
that targets the base branch in the workloop configuration, and merges it once
every check on its head commit is green, posting `forger/verify` first. It never
checks out or runs the pull request's code. The file is the project's once
written: `setup --upgrade` regenerates it only while it is unrefined. `check
safety` fails when a bot is configured and the file is missing, or when it does
not wait for a workflow that runs on pull requests. To opt out, waive
`safety.dependency-merge` in `.forger/waivers.json`.

## A change on a sensitive path has a threat note (check: safety.threat-note)

Analysers are weak on broken access control and on an unsafe design, so the
change says what can go wrong. List the paths that handle a person's account or
data as `"sensitive_paths"` in `.forger/safety.json`; with none the opinion finds
nothing. When the diff touches one, the pull request body needs a `## Threat
note` section with a list item for each thing that can go wrong, in the form
`- what can go wrong: what the change does about it`. The section answers the
four questions of threat modelling in short: what are we changing, what can go
wrong, what do we do about it, did it work. A missing section, a section with
only its heading, and an item with nothing after the colon are findings, and a
finding names the sensitive paths the diff touched. The check holds that the note
exists and has its parts; whether it is right is for the verifier and the owner.

## A change to a guard file is the owner's (guard_paths)

The files that guard the project (the hook's configuration, the harness settings
that install the hook, the gates and verify settings in the workloop
configuration, the safety configuration and the CI workflows) are held for the
owner: a pull request that touches one is not merged by the loop, whatever its
ticket's Merge section says. List more as `"guard_paths"` in `.forger/safety.json`;
the defaults stay whatever the list says. A worker also never approves a review,
starts a workflow, sets a secret, edits an issue's text, labels or state, skips
git's hooks, or posts the owner's approval; the hook refuses each.

## Access is reviewed (template: safety.access-reviewed)

No check can decide who may read or change whose data; it takes a reviewer who
reads the whole app. Set `access_review.every_merged` in `.forger/safety.json`
and the loop files one access review after that many merges, from the template
in `.forger/templates/access-review.md`, unless one is still open. The reviewer
lists every route, handler or command that touches stored data, says whose data
it is, names the test that shows another person is refused, and files a ticket
for each missing test or missing refusal. `0`, or leaving it out, is off.

## Lockfiles are frozen in the gates

The gates install with the frozen-lockfile flag of your dependency installer, so a
dependency never changes underneath a green run. A lockfile that would change is
a failed gate, fixed by committing the lockfile deliberately.

## Destructive commands are listed

The project's `process.md` gotchas list every command that destroys data (drops,
truncates, force pushes, recursive deletes) and say who may run it and where.
An unlisted destructive command is not run.
