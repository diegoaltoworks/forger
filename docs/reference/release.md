# Releases

What a version means, how the next one is decided, the forms of `release` and how a merged release is tagged.

## What a version means

The plugin's manifest and the engine's package hold one version, `x.y.z`. An
update of an installed copy moves it from one version to the next, and the
changelog says what the move brought. A release is a ticket the loop builds like
any other: the base branch takes a change only through a verified pull request,
so `release` never writes to it, makes no commit, no tag and no push. The tag comes after the merge, from a workflow.

## How the bump is decided

The changes are the tickets merged since the tag `v<current version>`; with no
such tag, every ticket merged since the version was last changed in the first
release file. The bump comes from the labels of those tickets:

- `patch` when none is an enhancement;
- `minor` when one carries `enhancement`;
- `major` when one carries `breaking`, or `minor` while the version is below 1.0.0.

With no change there is nothing to release. `--bump` replaces the computed bump.
The files must agree on the current version; when they do not, the command names them.

## What a changelog entry holds

The labels of a ticket decide its heading. The first row that matches wins.

| Label | Heading |
|---|---|
| `internal` | Internal |
| `documentation` | Documentation |
| `enhancement` | Added |
| `bug` | Fixed |
| none of these | Changed |

The headings stand in the order Added, Changed, Fixed, Documentation, Internal.
Label a ticket `internal` when its work has no effect for a user of the project.

Above the first list, the release ticket's worker writes a short summary, one plain sentence in each line:

- `### What is new`
- `### To update`: what a project must do, or that it must do nothing
- `### What behaves differently`: or that nothing does

The entry must start with these three headings, in this order, with at least one
line under each. `release --check` fails an entry that does not, and that command
is how the release ticket asks for the summary.

## Configuration

`release.files` lists JSON files with the key that holds the version in each;
`release.pins` lists text files that name the release tag as `v<version>`, such as an install skill that fetches the release it ships in; `release.changelog` is the changelog's path (default `CHANGELOG.md`). With no
`release.files` the command says releases are not configured and exits 1. See
[configuration](configuration.md).

## The forms

| Form | What it does |
|---|---|
| `release --plan [--json] [--bump B]` | Prints the current version, the bump, the next version and the changes, one line each with its ticket and pull request |
| `release --file` | Files the release ticket with the intake label, and none while one is open. Filing it is the owner's word |
| `release --write --version V` | Writes V into every release file, replaces `v<current version>` with `v<V>` in every pinned file and says which it wrote, and puts an entry for it on top of the changelog, grouped by [heading](#what-a-changelog-entry-holds). The release ticket's worker runs it |
| `release --check [--version V]` | With no version, checks the one the version files agree on. Exits 0 when every file holds V, no pinned file names another version's tag, and the changelog's first entry is for V and starts with its [summary](#what-a-changelog-entry-holds), else 1 with what differs |
| `release --notes --version V` | Prints the changelog's entry for V without its heading; exits 1 when there is none. The workflow uses it as the text of the published release |

## While a release waits on its checks

A ticket that merges while the release pull request waits can move its head, and a
CI that cancels superseded runs then leaves the release with cancelled checks that
nobody runs again. Hold ticket merges until the release has merged, or release from
a fixed commit: leave the release branch where it is while its checks run.
`status` flags an open pull request that changes the changelog and every release
file and whose latest check runs were cancelled, with the command that runs them again.

## Tagging

`.github/workflows/release.yml` runs on a push to the base branch that changes a
release file. It reads the version; when the tag `v<version>` does not exist it
makes that tag on the pushed commit and publishes a release of that name whose text is
`release --notes`. When the tag exists it does nothing. It holds write permission on
the contents and nothing else, makes no commit and pushes to no branch. The tag marks
the commit that holds the version, so `release --plan` counts the next changes from it,
and an installed copy can be pinned to a tag.

## Protecting release tags

An installed copy trusts the tag, so a tag must never move. Release tags are protected by a
tag ruleset on the repository that lets no one update or delete a tag matching `v*`, the
workflow that creates it included once it exists. Creating the ruleset is a step for the
owner, in the repository settings under rules; forger cannot make it. The install skill checks
the fetched commit against the tag as the host reports it (see
[`install.md`](install.md)), but only at the first install. An update does not compare the
tag, so without the ruleset a tag that moves later is not caught on the machine.
