# The tracker

How the engine reads the backlog. The tracker is a port with GitHub, Jira and a local file as kinds ([ADR 0023](../adr/0023-the-tracker-is-a-port-with-an-adapter-per-kind.md)); this page describes the GitHub kind unless it says otherwise.

## The port and its adapters

The engine asks a tracker about a ticket through the `Tracker` port
(`plugins/forger/engine/src/ports/tracker.ts`), recorded in
`docs/adr/0023-the-tracker-is-a-port-with-an-adapter-per-kind.md`. Reads are
methods; a write is data (`TrackerWrite`) that one method applies. The port
also says whether the backlog is in the tracker or in a file, so a caller does
not compare the kind, and names the account it acts as, which is who a recorded
decision is attributed to.

What a hand-back does is decided once, as writes, and each tracker says how:

- a decline is a label change (intake label out, `needs-info` in) and a comment;
- a hand-over, a failed probe and a ticket set aside are the `needs-human` label
  and a comment, and the first two then take the intake label off;
- the owner's answer is two writes, `needs-human` removed and then the intake
  label added, so the first can hold when the second fails;
- an owner review marks the issue with a label write; the pull request is on the
  code host and keeps its own `gh pr edit` command;
- `setup` creates the labels a repository lacks with label-creating writes.

The tickets the engine files go through the same tracker: a flaky gate, a
periodic review, a failed delivery, a critique's findings, the ticket for a
revert and a replay's requests are file writes, and a later sighting is a
comment on the open ticket found by a list of tickets by state, label and
title. One function gives a filed ticket's labels: the labels the caller names,
and the intake label when the backlog is in the tracker. The loop's status issue
(the halt signal) is one ticket found by its title, the lowest number when
several match; setting it is a comment and a label write, clearing it a label
write, and a pin that fails does not fail the rest.

The manager reads through the tracker too: the tickets of a query with their
number, title, labels and text (what waits on the owner, the rework measure and
the merged tickets' texts), whether a ticket exists (what `resume` checks when
the backlog is in the tracker), a ticket's state with the pull requests that
close it (`facts`), and the tickets labelled `structure` (a ticket check's
placement context). The tracker also says what a person runs to list the
tickets with a label, so the recommendation printed when a read fails comes
from the adapter.

Three reads are GraphQL queries and one write is a GraphQL mutation: the open
tickets with a label, each with its text and its native blockers (a ticket
check compares with them; a failure carries the tracker's own error); one
ticket's text, native blockers and the tracker's own reference for it; and, for
a list of tickets, whether each is closed and which merged pull request closed
it (the failure catalogue is checked against these). The write blocks one ticket
by another, named by those references: the port does not say what a reference
is, so GitHub uses a node id and another tracker can use its key. Which blockers
to link stays a pure decision over the ticket's text.

A function that applies these reads the ticket's labels back through the same
tracker to check the label held.

The adapters live in `plugins/forger/engine/src/tracker/`. `openTracker` gives
the GitHub one for `github`, `local` and `none`, since for those kinds a ticket
named by a number is read from GitHub; they differ in where the backlog is.
For `jira` it gives the Jira one. A command reaches the tracker through its
context's `tracker()`, and every ticket read goes through it: `verify` reads the
criteria there, `merge` the worker's Merge section, and `contract`, `pipeline`
and `check ticket` the ticket they are given. The spec, guards, structure and
docs checks read the branch's ticket from the tracker their caller hands them;
without one they read no ticket. Only the tracker folder makes a tracker of a
given kind itself, and a test in it holds that. Selection stays with the
`Backlog` interface, and pull requests stay on the code host.

## Adding a kind

A new kind is added in these places, and the type checker lists them: the
config's type for the kind, `openTracker`, and the functions in
`plugins/forger/engine/src/config/tracker-questions.ts` that answer for a kind
(where the Backlog is, whether the verify status is published on the code host,
how a pull request names its ticket), with the worker's text in
`plugins/forger/engine/src/tracker/worker-backlog.ts`. Each is a `switch` with
no default branch. Two tests in the tracker folder hold the rest: no file
outside it names a `gh issue` or `gh label` command, and none outside the
config and tracker folders reads the kind.

## Jira documents and ticket markdown

A Jira issue's text is a document in Atlassian Document Format, a tree of nodes
in JSON. Two pure functions in `plugins/forger/engine/src/tracker/jira/` convert
it; the Jira adapter calls them.

- **Read** (`adfToMarkdown`): paragraphs, headings, bullet and ordered lists
  (nested lists indent), code blocks with their language, rules, hard breaks,
  and the marks code, strong, emphasis and link. A task item is a checkbox
  item, checked when its state is done; a plain list item that begins `[ ]` or
  `[x]` is one too. Text is written as it is, with no escaping, and code-font
  text goes between backticks, so a command comes out character for character.
  A node it does not know (a mention, an emoji, a panel, a table, media) keeps
  its text, or the text of the nodes inside it.
- **Written** (`markdownToAdf`): a version 1 document with only the nodes
  above. A checkbox item is a plain list item whose text begins `[ ]` or
  `[x]`. Markdown with no node of its own (a table, a quote, raw HTML) is
  written as paragraph text and comes back unchanged.

A ticket in the engine's shape keeps its sections and criteria through both.

## Tracker: Jira

With `tracker.kind` `jira`, the issues of one Jira Cloud project are the
backlog. Only the tracker moves to Jira: branches, pull requests, checks and
the merge stay on the code host, and a pull request names its ticket by the key
at the start of its title (`ABC-12: the summary`).

Settings, under `tracker.jira` in `.forger/workloop.config.json`:

- `site` - the https address of the Jira site.
- `project` - the key of the project that is the backlog.
- `jql` - replaces the intake label test of the backlog when set.
- `statuses` - `started`, `review` and `done`: the status each move leads to.
  A move names a status the project's workflow reaches by one transition from
  where the issue is; each is optional.
- `priority` - maps a Jira priority name to `P0`-`P3`.
- `effort` - a number field and two limits that sort its value into small,
  medium and large.
- `blocks_link` - the issue link type whose inward side is "blocked by".
- `cloud_id` - set when the token works only through the vendor's gateway.

The credential is two environment variables, `JIRA_EMAIL` and `JIRA_API_TOKEN`.
They are never written to the config, a log or a command line: the call hands
them to `curl` on standard input.

How the loop reads an issue: it is intake when it carries the intake label and
is not in a done status category; its priority and effort come from the mapped
priority and the effort field; its blockers are the issues linked by
`blocks_link`; it is complete when its status category is done.

The three status moves happen at the start of a run, when the pull request is
opened and at the merge. A move with no configured status does nothing, except
that a merge with no `done` status comments the pull request's address on the
issue and swaps the intake label for `merged`. A missing transition is logged
and the run goes on.

The loop's status issue is a Jira issue titled as on GitHub, made by `setup`
when the credential is set and otherwise by the first halt.

What a team sets up on its side: a project whose workflow has a transition to
each configured status, the intake label on the issues to work, a link type for
blockers, and an API token for an account that may browse, create and
transition issues in the project.

Jira does not prove an approval: the engine cannot read from it who wrote one.
`merge` therefore holds the pull request of an `owner reviews` ticket, also after
`approve`, and the owner merges it on the code host.

`check tracker` says, one line each, whether the two variables are set, whether
the site accepts the credential, whether the project exists and whether each
configured status is one the project has; a status the project lacks fails and
the line names the statuses it has. It passes with one line for the other kinds.
`measure` and `report` read through the port, show a ticket by its key and its
address on the site, and find a ticket's pull request by the key in its title.

## Tracker: GitHub Issues

With `tracker.kind` `github`, the issues are the backlog (see
`docs/adr/0001-github-issues-are-the-backlog.md`). The engine reads them with
one `gh api graphql` query and maps them to tickets:

| On the issue | On the ticket |
|---|---|
| open, with the intake label | `not_started`, id `issue-<n>` |
| closed by a merged PR, or by a commit on the base branch | `completed`, whatever labels it still carries |
| closed, with the `merged` label | `completed`: the engine closed it after its PR merged |
| open, though a merged PR of the loop's names it | `merged_open` - not picked, and not done |
| closed any other way | `closed` - not done, and not work to start |
| `needs-human` / `deferred` label | `needs_human` / `deferred` |
| `P0`-`P3` label | `priority` (none reads as P3; ties go to the older issue) |
| `effort:small` / `effort:medium` / `effort:large` | `effort` |
| native blocked-by | `depends_on` |
| a label matching `tracker.ignore` | not a ticket |

A squash merge can leave the commit, not the pull request, recorded as what
closed the issue, so the code host is asked whether that commit is on the base
branch; a closing reference in a commit elsewhere is not a merge. The pull
request that merged the ticket is then read from that commit, and counts when it
merged into `base_branch`. `backlog`
prints a line for each closed issue that is not `completed` and holds open
tickets, with how many it holds.

The code host closes an issue from `Closes #n` only when the PR merges into the
repository's default branch. When `base_branch` is another branch, `merge` closes
the ticket of the PR's `feat/issue-<n>` branch itself: it comments with the PR,
adds the `merged` label and removes the intake and hand-back labels. A close that
fails leaves the merge standing and is printed.

A merged PR into the base branch, opened by one of the loop's accounts (the one it runs as, the project's GitHub App, or one in
`tracker.loop_logins`), names a ticket by
that branch or by a closing line in its body. While such a ticket is open it is
not picked and `backlog` says so. Close it, or, to have it built again, close and
reopen it: a ticket reopened after the merge is work again.

A blocker that is not itself a ticket (no intake label, or ignored, such as a
decision) is satisfied once it is closed. A `gh` failure stops the engine
rather than reading as an empty backlog, and its error quotes what `gh` printed.

The query reads the open intake issues and only the most recently closed ones,
those with the intake label and those with `merged`;
a dependency's status comes with the blocker itself, so the closed history is
never scanned. Its page sizes are kept small, and a test holds the query's
worst-case rate-limit cost, computed from the query text, to a stated budget. A
list longer than its page fails the read rather than dropping a blocker. The
engine reads the backlog once per iteration (after the worker runs) and reuses
it; one `status` or `backlog` call is one read.

- **Planners** create one issue per ticket (intake label, blocking edges as
  GitHub's native blocked-by dependencies).
- **The worker** branches as `feat/issue-<n>`, claims the issue by assigning
  itself (not with a GitHub App's token, which GitHub refuses as assignee), and puts `Closes #n` in the PR body so the squash merge closes it
  (`merge` closes it where the code host will not). The merge is the status
  update.

With `local` or `none`, `backlog.json` is the backlog and the worker sets a
ticket's `status` there in its PR.

