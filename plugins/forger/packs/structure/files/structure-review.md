## What this is

A whole-repo structure review, filed by the loop because enough tickets merged, or the structure baseline grew past its threshold, since the last one.
The per-ticket check stops new debt; this review steps back and asks whether the tree still fits the product.
Read the code, not just the tree.

## What to build

Write `docs/review-code-structure.md`, overwriting the last one (git keeps the history). It covers each area below, ranks the findings by how much they hurt, gives a target structure with its rules, and names what to keep:

- how each package is organised, and the boundaries between packages
- the boundary between server code and browser code
- names against the glossary
- file sizes and folders that outgrew their purpose
- leftovers: dead code, shims, copies
- tests: where they live and what they leave unguarded
- the type safety of contracts between modules
- error handling
- i18n
- what will hurt first

Under `## Long files`, list the files over the indicator that `check structure` warns about, and the ones that grew most since the last review (`git diff --numstat` from the commit that last wrote the review).
For each, say split or keep, and why. A long file is not a finding by itself.

Record the structure decision as an ADR.

Draft the follow-up tickets under `## Drafted tickets`. When the review merges, the loop files each one as a queued ticket, so write each to be built as it stands.
A ticket of one phase waits for every ticket of the phase before it:

1. `enforcement`: rules into `.forger/structure.json`, boundaries, frozen folders.
2. `expand`: create the new folders.
3. `migrate`: move files in batches.
4. `contract`: empty the baseline, then freeze.

Give each draft the shape of the indented example, written without the indent. `Blocked by` holds the titles of other drafts, one a line, or "none"; each criterion takes a form `check ticket` accepts.
`check drafts docs/review-code-structure.md` says what is wrong with one. With nothing to draft, write "none".

When this ticket lists tickets of the last review that are still open, add `## Open from the last review` to the document: name each by its number with its status.
Do not draft one of them again; `check drafts` refuses a draft that has the title of an open ticket named there.

    ## Drafted tickets

    ### Freeze the folder that outgrew its purpose

    Priority: P2
    Phase: enforcement

    #### Problem

    The folder takes every new file, whatever it is about.

    #### What to build

    List the folder as frozen.

    #### Acceptance

    - [ ] `check structure` exits 0

    #### Knock-on

    `.forger/structure.json`

    #### Blocked by

    none

## Acceptance

- [ ] `ls docs/review-code-structure.md` exits 0
- [ ] `grep -c "## Findings" docs/review-code-structure.md` prints a number of at least 1
- [ ] `grep -c "## Target structure" docs/review-code-structure.md` prints a number of at least 1
- [ ] `grep -c "## Keep" docs/review-code-structure.md` prints a number of at least 1
- [ ] `grep -c "## Long files" docs/review-code-structure.md` prints a number of at least 1
- [ ] `grep -c "## Drafted tickets" docs/review-code-structure.md` prints a number of at least 1
- [ ] `check drafts docs/review-code-structure.md` exits 0
- [ ] `grep -rlc "structure" docs/adr` prints a number of at least 1
- [ ] Gates green

## Guards

none

## Knock-on

`docs/review-code-structure.md`, the ADR folder, `.forger/structure.json` only when the review says so.

## Docs, examples and help

none

## Design review

none

## Languages

none
