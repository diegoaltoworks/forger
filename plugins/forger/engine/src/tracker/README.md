# tracker

The `Tracker` port's GitHub adapter, and the one place that turns the
configured kind into a tracker. A read is a method and a write is data.

## Files

- `github-command.ts` - the `gh` command of each read and of each write.
  One function quotes a label, a title or a text. Pure.
- `github-tracker.ts` - `githubTracker`, the port over the two command
  functions a command gets. It also answers the account it acts as.
  It reads from the API who wrote each comment and each version of an issue.
  It answers the manager's reads too: tickets with their labels and text,
  existence and state. A call takes the plain one unless the caller asks
  for the whole result.
- `quote.ts` - quotes a label, a title or a text for the shell. Pure.
- `intake-reads.ts` - the reads `intake` needs: one issue with its authors and history, and comments. Pure.
- `github-graphql.ts` - the GraphQL calls and the parsers of their answers.
  Pure. Three calls read. They give the open tickets with a label.
  They give a ticket's text and blockers with its node id. They give the facts
  of several tickets. One call blocks a ticket by another.
- `on-github.ts` - `onGithubTracker`, whether a config's tickets are GitHub issues. Pure.
- `filed-labels.ts` - `filedLabels`, the labels of a filed ticket. The caller's
  own, and the intake label when the backlog is in the tracker. Pure.
- `open.ts` - `openTracker`, the tracker for a config's kind. The kinds on
  GitHub read GitHub and differ in where the backlog is; `jira` reads its project. The loop opens one and
  hands it to what hands a ticket back.
- `clean-writes.ts` - wraps a tracker so each text it writes goes through a
  cleaner first. `openTracker` applies it. Pure.
- `worker-backlog.ts` - what the worker is told about its backlog and its pull
  request, for each kind. Pure, a `switch` with no default branch.
- `pull-request-title.ts` - the title of a ticket's pull request and the reader of the ticket a title names, for each kind. Pure.
- `ticket-view.ts` - what `work ticket` prints. Pure.
- `jira/` - Jira text, the Jira call, and the Jira adapter of the port with its status moves. See its README.
- `tracker-rules.test.ts` - two rules keep the port whole. No file outside
  this folder names a `gh issue` or `gh label` command. None outside `config`
  and this folder reads the tracker kind.

## Entry point

`index.ts`. The port's types are in `ports/tracker.ts`.

## May import

The core: `ports`, `config` (the tracker setting). No adapter: all its I/O goes
through the command functions it receives.
