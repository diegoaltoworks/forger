# Security policy

## Reporting a vulnerability

Report a vulnerability in private, through GitHub's private vulnerability
reporting for this repository: open the repository's **Security** tab and choose
**Report a vulnerability**. Please do not open a public issue or pull request for
it.

A good report names the affected area, the steps to reproduce it and what an
attacker gains. A report gets an answer: an acknowledgement first, then a
verdict on whether it is in scope, and a fix or a reason when there is none.

## What is in scope

- The engine: the loop, the supervisor, the tracker adapters and the checks.
- The hook layer that guards a worker's tool calls.
- The install skills and the setup command, and what they fetch and write.
- The workflows under `.github/workflows`.

A weakness in a tool the worker runs, or in a project that uses forger, belongs
to that tool or project. A weakness in how forger installs, runs or hands it
work is in scope here.

## What forger already does

`docs/reference/safety.md` describes the layers that bound an unattended
worker, how dependencies are kept current and how a vulnerable version is
blocked.
