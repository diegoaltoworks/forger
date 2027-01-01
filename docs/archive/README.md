# Archive

Plans whose work has shipped, kept for the record. They guide nothing now: their tickets have merged and their decisions live in the decision records under `docs/adr/`.

## What it holds

- [plan-foundation.md](plan-foundation.md): made forger stand on its own, as a deterministic core a model cannot talk its way past.
- [plan-supervisor.md](plan-supervisor.md): built the supervisor, the process that starts and restarts engines and tells the owner what it cannot recover.
- [plan-working-apps.md](plan-working-apps.md): closed the gap between a merged ticket and an app that works, as packs, checks and the delivery step.
- [plan-docs-cleanup.md](plan-docs-cleanup.md): audited the long pages against each other and the code, and ordered the clean-up that followed.
- [plan-outliving-the-session.md](plan-outliving-the-session.md): kept a detached supervisor or engine alive after its session, and updated a running loop with one command.
- [plan-install-by-skills.md](plan-install-by-skills.md): studied installing forger with `npx skills add`, which became the install the README leads with.
