# Design skills

The `product` flavour brings two public design skills into forger's loop: one
draws a screen and one reviews it. Neither is required, and neither decides a
merge. This page also names the design skills that do not suit an unattended run.

## Slot mapping

| Slot | Skill | Without it |
|---|---|---|
| prototype | [frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) (Apache-2.0) | forger's prototype step |
| design | frontend-design | forger's style-frame step |
| design_review | [web-design-guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines) (MIT) | forger's design review step |

- `prototype` runs only for creative intent.
- `design_review` runs only with the `ui` pack, on a change that touches a screen.
- `web-design-guidelines` reads the interface code and reports by file and line. Forger's built-in step reads the captures.
- Where a skill and the project's design direction file disagree, the direction file wins.

## Install

| Skill | How, in Claude Code |
|---|---|
| frontend-design | `/plugin install frontend-design@claude-plugins-official` |
| web-design-guidelines | `npx skills add vercel-labs/agent-skills --skill web-design-guidelines` |

Forger also finds either skill when it is copied into the skills directory.

## Use it

Run it on a branch, then merge the pull request: setup refuses on the base branch.

```
forger setup --flavour product --packs base,structure,ui
```

## Do not run unattended

These skills can help when you are present. Do not map them in a flavour that the
loop runs.

| Skill | Why |
|---|---|
| [impeccable](https://github.com/pbakaus/impeccable) | Its live mode waits for a person to pick a variant on a page in the browser, and it runs its own program. |
| [taste-skill](https://github.com/Leonxlnx/taste-skill) | The full kit registers a Stop hook that runs its checks when the agent finishes a turn, and can hold the end of the session. |
| [AccessLint](https://github.com/AccessLint/skills) | Its regression check stashes the working tree, which a loop's worktrees share, and it runs unpinned tools. |
