# Safety

What keeps an unattended worker within bounds.

## Safety

The worker runs headless with `--dangerously-skip-permissions`. Keep the repo's
data-safety and write-scope rules in `.forger/process.md` explicit and enforced
by tests, not convention - the loop will do exactly what the backlog tells it to.

## The tracker's site is not the worker's

With the tracker kind `jira`, the worker's hook has one more rule, `tracker-site`.
A command that names the configured site's host, or the vendor's gateway host,
is refused with a message that points at `work ticket <n>`; the engine reads and
moves the issues. The rule is on for every worker whatever `.forger/hooks.json`
says, and with the other kinds it refuses nothing. The engine's own calls are
not a worker's and are not judged by it. With this kind a pull request's title
begins with the issue's key and its body holds no closing reference: `verify`
and `merge` refuse one.

## A session stays in its own folder

The worker's hook refuses a `cd` or a write in the loop's checkout outside the
worker's worktree. A verifier is started by a worker's `verify` call, and its
own folder is its copy of the pull request: it may `cd` into that copy and
write there, and nowhere else in the loop's checkout. A worker is still refused
in every verify copy.

## Guards hold

A guarantee (a coverage floor, a budget, a threshold, a test) is the owner's to
change, not the worker's. `check guards` runs with the other gates and fails a
diff that lowers a minimum, raises a maximum, changes a number whose direction
the key name does not give, deletes a guard or test file, or adds a skip to a
test. The owner records the change with `decide <n>`; naming the file in the
ticket's Decisions section lets that file through.

## A lockfile change has a reason

With the safety pack, `check safety` reports a change to a lockfile that no
reason covers, and names the file. The reason is the `dependencies` label on the
ticket of the branch (`feat/issue-<n>`), or a line in the pull request body that
starts with `Lockfile:` and says why. The opinion is `safety.lockfile-change`.
It warns by default. `"lockfile_change": "fail"` in `.forger/safety.json` makes
it fail the check; the pull request body can only be read once the pull request
is open, so until then the label is the one reason that passes. In CI the ticket
is read only when the job gives the tracker a token; the body is also read from
the pull request's event.

## A sensitive path has a threat note

`sensitive_paths` in `.forger/safety.json` is a list of globs for the paths that
handle a person's account or data. When the branch's diff touches one, `check
safety` (opinion `safety.threat-note`) reads the pull request body for a `##
Threat note` section holding at least one list item `what can go wrong: what the
change does about it`. It fails on a missing section, a section with only its
heading, and an item with nothing said about what is done, and names the
sensitive paths touched. With no `sensitive_paths` it finds nothing. The body is
read as for the lockfile reason. The check holds that the note exists and has its
parts; whether it is right is for the verifier and the owner.

Three layers keep versions in hand:

- The dependency pass (`deps`) adopts new versions once they are older than
  `deps.cooldown_days`.
- The lockfile opinion stops drift: a version does not move inside other work
  without a word of why.
- The dependency audit (`safety.dependency-audit`) blocks versions with a known
  vulnerability.

A dependency bot sits beside the pass. When `setup` installs the safety pack and
finds a Renovate or Dependabot configuration, it prints the setting for the same
cooldown and the setting that groups patch and minor updates. It writes neither.

## Access is reviewed

No check can decide who may read or change whose data. With the safety pack, set
`access_review.every_merged` in `.forger/safety.json` and the loop files one
access review after that many merges, unless one is still open. The reviewer
lists every route, handler or command that touches stored data, whose data it
is, and the test that shows another person is refused, then files a ticket per
missing test or refusal. `0`, or leaving it out, is off. The opinion is
`safety.access-reviewed`.
