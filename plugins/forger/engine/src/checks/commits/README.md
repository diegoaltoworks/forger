# commits

The check a CI job runs on a pull request's commits. It is not a pack check:
`check` does not run it, because it needs the host's account for each author.

`authors.ts` fails each commit whose author is not one of the allowed accounts,
and each message with a `Co-authored-by` line. The workflow names the accounts.

```
bun src/checks/commits/authors.ts <commits.json> <commit count> <allowed login>...
```

`commits.json` is the answer of the GitHub endpoint that lists a pull request's
commits. The run fails when the list is shorter than the commit count.

May import nothing from the engine.
