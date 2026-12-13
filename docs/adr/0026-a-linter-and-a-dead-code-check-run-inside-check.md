# A linter and a dead-code check run inside check

Status: Accepted

## Context

The compiler and the tests were the only checks on the code. Nothing flagged a suspicious construct, an export no code uses, or a lint-disable comment naming a tool the project did not have.

## Decision

- Biome lints both TypeScript projects. The correctness, suspicious and security groups run, and a warning fails the run. Formatting is off. Biome is one pinned binary with no plugin tree, which keeps the supply chain short, so it was chosen over ESLint.
- Knip runs in the engine's `check` and fails on an unused file, export or dependency. Its entry points are the command line, the semgrep script and the tests.
- Both tools are dev dependencies. The engine keeps no runtime dependency.
- A rule that does not fit the code is switched off in `biome.jsonc` beside a comment that gives the reason. A single finding that is accepted carries a `biome-ignore` comment that gives the reason.

## Consequences

- The gates command in the config is unchanged, since the tools run inside `bun run check`.
- An export that only its own file uses loses its `export`; one that another file needs is imported there and stays.
