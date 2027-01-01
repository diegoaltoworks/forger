# Open issues: review and solution spike

A review of the backlog that keeps only the issues still open. It records proposed solutions, not approved changes to the engine's authority or completed builds. Issue numbers link to the backlog; the issue and its Decisions override this page.

## Proving work and longer-term plans

- [#311](https://github.com/diegoaltoworks/forger/issues/311) and
  [#312](https://github.com/diegoaltoworks/forger/issues/312): host and Docker
  backends already ship, as `docs/reference/adapters.md` records. The remaining
  proof needs an actual sample-repository run, configured image, reachable Docker
  API and model credentials. Record exact engine/image revisions, scoped credential
  mode, limits, merged PR and cold/warm timings. A unit test is not that proof.
  Keep #312 as the umbrella until #311 provides it.
- [#275](https://github.com/diegoaltoworks/forger/issues/275): the adapter reference
  still marks Codex, Copilot and OpenCode unproven. Use the same small sample ticket
  in independent clean runs, record gates/verification/merge and harness identity,
  and file failures separately. This spike did not launch authenticated workers or
  merge sample PRs. Tool presence alone would not satisfy the acceptance criteria.
- [#81](https://github.com/diegoaltoworks/forger/issues/81): later comments supersede
  the original missing-tool blocker: SLCR was installed. The remaining trial needs
  a pinned baseline replay, stable requirements for the sample app, and a second
  replay using the same request set with the spec pack. Recheck the prerequisites
  on the actual trial host; do not reinstall blindly. Record unknown requirements
  per run and whether validators catch a deliberate regression.
- [#82](https://github.com/diegoaltoworks/forger/issues/82): retain the dependency on
  #81. ADR 0007 explicitly delays the TypeScript provider until the trial. If the
  trial supports it, implement the normalized provider port with SLCR fixture
  parity and MIT attribution, not a separate interpretation of the checks.
- [#301](https://github.com/diegoaltoworks/forger/issues/301): build on the CI tick
  and the existing interface plans. First establish tenant/repository authorization,
  credential isolation and durable owner decisions over engine ports; then expose
  one repository's status and approval flow. A dashboard alone does not prove
  safe hosted execution. This is roadmap work, not a ready implementation ticket.
- [#302](https://github.com/diegoaltoworks/forger/issues/302): inventory project
  literals in generated commands/templates and consumers of fixed ticket headings.
  Introduce a versioned section schema with current headings as defaults. Render
  and parse from that same schema, testing legacy issues and overrides. Keep
  security/approval fields mandatory; configurability must not remove authority
  checks. The issue is too broad to call ready without that inventory.
- [#577](https://github.com/diegoaltoworks/forger/issues/577): deliberately deferred.
  A useful bounded spike is a pure release-rule evaluator over merged-ticket and
  health facts, with no deploy capability. Credential isolation, branch pinning,
  failure/rollback policy and approval authority must be decided before enabling
  unattended deploys. This review does not grant that authority.
- [#200](https://github.com/diegoaltoworks/forger/issues/200): generated loop status,
  not a build ticket. Its November timestamp is stale; treat it as historical
  until reconciled with the current engine, never as evidence that a loop is live.
