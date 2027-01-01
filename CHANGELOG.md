# Changelog

## 0.9.2

### What is new

- `forger run --ticket <n>` builds, verifies and merges one named ticket, and then ends.
- A worker container can now start on a private repository with the sample images.
- You can set the author of the commits that a container worker makes with `worker.author`.

### To update

- Run `/forger:update` or `forger install --restart` in each project that is set up.
- If your project does not use the `docker` sandbox, you need to do nothing more.
- If your project uses the `docker` sandbox with its own image, run `forger check sandbox` and repair what it names.
- If you copied a sample image before this release, copy it again or add the folders that `forger check sandbox` names.

### What behaves differently

- The loop now merges the pull requests of its own GitHub App, with no entry in `tracker.loop_logins`.
- `verify` now accepts the proof of a verifier that ran in a container.
- If `verify` cannot read the log of that container, it records no verdict and the loop tries again later.
- An open pull request from a container worker now counts as waiting, not as a failed run.
- `check sandbox` now fails an image that has no `gh` or that does not prepare the work and cache folders.

### Added

- #1052 feat: one job builds one named ticket and ends (PR #1086)

### Fixed

- #1089 feat: a verdict from a container keeps its proof (PR #1090)
- #1087 feat: a worker container starts on a private repository with the sample images (PR #1092)
- #1088 feat: the loop merges the pull requests of its own GitHub App (PR #1094)

## 0.9.1

### Added

- #1046 feat: one command shows that forger refuses each bad merge (PR #1067)
- #1047 feat: only a trusted account can start work from an issue (PR #1073)
- #1050 feat: a loop stops starting work at its daily spending limit (PR #1075)
- #1071 feat: a release says what changes for the reader (PR #1076)
- #1074 feat: a ticket that does not say what it touches gets a warning (PR #1079)
- #1048 feat: forger answers a new issue with questions or a draft ticket (PR #1078)

### Fixed

- #1064 feat: a merged ticket is never picked again (PR #1066)
- #1068 feat: the loop's issue shows what the loop does now (PR #1081)
- #1069 feat: a slow CI machine does not fail a good commit (PR #1082)
- #1070 feat: the state branch holds no host name and no home folder (PR #1083)

### Documentation

- #1072 feat: the mission and the plan for running anywhere are up to date (PR #1077)

## 0.9.0

### What is new

- The report shows the pushes and CI runs of each ticket.
- A project can name the forger version that it runs.
- A change that touches a screen now gets a design review before the merge, when the `ui` pack is installed.
- The desk groups decisions and takes one answer for the easy ones.
- `check a11y` finds small tap targets and motion that does not stop.
- A new `product` flavour draws a finished frame for an ordinary interface.

### To update

- Run `/forger:update` or `forger install --restart` in each project that is set up.
- Expect one new `verify` for each pull request that is open at the update.

### What behaves differently

- The engine, not the worker, now verifies and merges each pull request.
- `verify` now runs the gates that the base branch defines.
- A worker pushes only after the gates pass.
- A pull request that the owner sends back now waits for a worker to take it.
- A change to the hook file of any harness now waits for the owner.
- An update that you start in one project no longer touches another project.

### Added

- #936 feat: the report shows pushes and CI runs per ticket (PR #1016)
- #937 feat: the worker pushes once the gate passes, and one review round goes out in one push (PR #1019)
- #946 feat: the structure review document path is configurable, and unfiled drafts reach the owner (PR #1021)
- #982 feat: commands take their output, exit code and adapters through the command context (PR #1022)
- #983 feat: the check, verify, merge, recover, events and hook commands are covered in full (PR #1023)
- #984 feat: the commands that run and report on the loop are covered in full (PR #1024)
- #801 feat: the command folder is covered in full (PR #1025)
- #985 feat: the engine and the supervisor process are covered in full (PR #1026)
- #802 feat: the loop and the supervisor are covered in full (PR #1027)
- #987 feat: check a11y fails small tap targets and reports what axe could not decide (PR #1029)
- #988 feat: screenshot --wireframe audits the frame before the owner sees it (PR #1030)
- #990 feat: check a11y warns about motion that never stops under reduced motion (PR #1031)
- #939 feat: CI fails a pull request with a commit not made as the repository's account (PR #1020)
- #997 feat: each project runs the forger version it chose (PR #1008)
- #992 feat: a change that touches a screen gets a design review before the merge (PR #1034)
- #980 feat: the desk groups decisions and takes one answer for the easy ones (PR #981)
- #805 feat: every counted file holds full line and function coverage, and the floor is set to 100 (PR #1028)
- #998 feat: an update started in one project never touches another project (PR #1037)
- #993 feat: a product flavour draws a finished frame for an ordinary interface (PR #1044)
- #994 feat: the critique compares versions in place of scoring one (PR #1045)
- #995 feat: design review skills are scored on the same planted faults (PR #1059)

### Fixed

- #1017 feat: a shutdown leaves no child running, and the shutdown test no longer fails at random (PR #1018)
- #942 feat: plan how one loop runs anywhere (PR #1007)
- #1038 feat: a new user can follow the README from install to a working loop (PR #1043)
- #813 feat: the engine, not the worker, records the verdict and merges (PR #1001)
- #1033 feat: a sent-back pull request stays with the loop until a worker takes it (PR #1055)
- #1035 feat: verify leaves a check with no input report to the verifier (PR #1056)
- #1039 feat: guard every harness's hook file and state the limits of forger's protection (PR #1057)
- #1040 feat: the guides cover updating, own skills, design, the base pack and ticket labels (PR #1058)
- #1036 feat: the engine's tests pass inside a session's systemd scope (PR #1060)
- #1041 feat: events, limits, words and plans are each listed in one correct place (PR #1061)
- #1042 feat: the docs match what 0.9.0 ships, and the setup steps leave green gates (PR #1062)

## 0.8.2

### Added

- #989 feat: a named state fails when its text is cut off or spills out (PR #1009)
- #991 feat: a project keeps its design direction in one file that each worker reads (PR #1013)
- #929 feat: a budget can hold one number per member of a set, and a member with no number is a finding (PR #1014)

### Fixed

- #938 feat: verify runs a criterion's forger check itself, on a fetched base (PR #1006)
- #944 feat: a worker's result is read from its own ticket's branch and pull request (PR #1010)
- #945 feat: work merge waits for required checks a CI has not posted yet (PR #1011)

## 0.8.1

### Added

- #934 feat: a run that hits its deadline with its pull request open waits for verify (PR #1000)
- #935 feat: a halt names CI that never started, and its tickets return once CI runs (PR #1004)

### Fixed

- no ticket docs: plan how forger designs screens that are reliable, accessible and beautiful (PR #975)
- #986 feat: the engine compiles with the newer Bun types (PR #996)
- #703 feat: an owner-review hand-off is not picked again or counted as a failure (PR #999)
- #943 feat: a ticket closed by its squash commit counts as merged, and the engine looks again before it halts (PR #1002)

## 0.8.0

### Added

- #951 feat: orient and status warn when the supervisor shares the caller's scope (PR #966)
- #952 feat: one command updates forger under a running loop (PR #967)
- #957 feat: a ci pack finds runtime versions that disagree and caches that never refresh (PR #970)
- #958 feat: tickets and pull requests give the answer first, in short sentences (PR #971)
- #959 feat: plan one change across many repositories (PR #972)
- #962 feat: a ticket that changes CI gets a CI review step (PR #976)
- #964 feat: the ci pack finds work that CI does twice (PR #977)

### Fixed

- no ticket build(deps-dev): bump knip from 6.56.0 to 6.56.2 in /plugins/forger/engine in the minor-and-patch group (PR #941)
- no ticket build(deps-dev): bump the minor-and-patch group in /plugins/forger/starters/bun-typescript with 2 updates (PR #947)
- #950 feat: a detached loop survives the end of the session that started it (PR #960)
- #940 feat: forger removes its temporary files once they are no longer needed (PR #963)
- no ticket docs: record the open issues review and its proposed solutions (PR #954)
- no ticket docs: plan a loop that outlives its session and updates with one command (PR #953)
- #955 feat: verify accepts a closing reference written as a full URL (PR #968)
- #956 feat: forger migrate points the docs at the files it moved (PR #969)
- #961 feat: a project can add its own slot and keep the skill for it in its repository (PR #973)
- #965 feat: the branch and worktree of a merged ticket are removed again (PR #974)

## 0.7.0

### Added

- #884 feat: every project gets a workflow that merges dependency bot pull requests on green CI (PR #917)

### Fixed

- #916 feat: a behind dependency pull request is rebased by the bot, not left failed (PR #918)

## 0.6.0

### Added

- #858 feat: a mistyped flag or command says what was meant, with no stack trace (PR #863)
- #861 feat: forger version, and status names which engine runs the loop (PR #885)
- #868 feat: halt --wait returns once the engine has stopped and names its last ticket (PR #891)
- #871 feat: orient checks that git can reach the remote and names the failure (PR #893)
- #872 feat: the docs say what a pull request that is not a ticket's needs to pass verify (PR #898)
- #874 feat: reading the backlog links a body's Blocked by that is not linked natively (PR #900)
- #876 feat: engine, worker and supervisor processes name their repository in ps (PR #902)
- #881 feat: a timed-out ticket with a pull request continues on its branch, told which check failed (PR #904)
- #859 feat: forger --help is a short grouped overview, and forger help <command> shows one command (PR #906)
- #870 feat: supervise --install writes and enables a supervisor unit that survives a reboot (PR #907)
- #895 feat: one command installs or updates every part of forger to one version (PR #910)
- #857 feat: a dependency bot pull request merges when CI is green, without forger's verify (PR #905)
- #914 feat: the test files under checks read no index unchecked (PR #921)
- #915 feat: the test files under loop read no index unchecked (PR #922)
- #853 feat: the test files read no index unchecked, and the compiler holds it (PR #923)

### Fixed

- #862 feat: an upgrade conflict can be marked resolved, and a changed pack must change its version (PR #864)
- #816 feat: the owner-review hold reads the pull request and a checked approval, not the caller's environment (PR #822)
- #824 feat: the hook allows a plain read of the tracker's API with a variable in its path, and lets a project allow a tool server (PR #830)
- #821 feat: a worker cannot approve, re-configure or edit its way to a merge, and a guard file waits for the owner (PR #829)
- #783 feat: the sandbox and launcher pages live under reference, and the managing page is named for the manager (PR #852)
- #865 feat: a squash-merged ticket whose branch is gone counts as merged, and recover clears a nothing-merged halt (PR #888)
- #866 feat: orient closes the runs and clears the lock a dead engine left, and status marks a dead in-flight run stale (PR #889)
- #867 feat: status and orient list green unmerged ticket pull requests, and the supervisor tick merges them (PR #890)
- #869 feat: setup refuses to write into a checkout a live engine or supervisor holds (PR #892)
- #878 feat: stopping the engine ends its workers, and status names a worker with no engine (PR #896)
- #880 feat: a stopped run's changes are committed and pushed to its branch (PR #897)
- #873 feat: forger gc removes merged tickets' worktrees and branches and dead verify checkouts (PR #899)
- #875 feat: the engine starts every worker, gate and verifier without quiet test-output switches (PR #901)
- #879 feat: a ticket's time budget counts only time the machine was awake (PR #903)
- #912 feat: a refused owner-review merge labels the pull request and issue, so the supervisor stops retrying it (PR #913)
- #882 feat: setup refuses on the base branch, and branch protection is opt-in with --protect (PR #908)
- #894 feat: workers and verifiers leave no plugin records, and gc clears the ones left behind (PR #909)
- no ticket build(deps): bump actions/upload-artifact from 4.6.2 to 7.0.2 (PR #840)
- no ticket build(deps): bump actions/checkout from 4.4.0 to 7.0.1 (PR #837)
- no ticket build(deps): bump actions/download-artifact from 4.3.0 to 8.0.2 (PR #842)
- #883 feat: the engine installs a changed lockfile in a ticket's worktree before its worker starts (PR #919)
- #832 feat: the starter workflow pins its actions by commit (PR #920)
- #924 feat: a merge held for a guard file labels the pull request owner-review (PR #925)
- no ticket build(deps-dev): bump @types/bun from 1.4.4 to 1.4.5 in /plugins/forger/starters/bun-typescript in the minor-and-patch group across 1 directory (PR #836)
- no ticket build(deps-dev): bump @types/bun from 1.4.4 to 1.4.5 in /tools/brand in the minor-and-patch group across 1 directory (PR #839)
- no ticket build(deps-dev): bump typescript from 5.9.3 to 7.0.2 in /plugins/forger/engine (PR #838)
- no ticket build(deps-dev): bump typescript from 5.9.3 to 7.0.2 in /plugins/forger/starters/bun-typescript (PR #841)
- no ticket build(deps-dev): bump typescript from 5.9.3 to 7.0.2 in /tools/brand (PR #843)
- no ticket build(deps-dev): bump the minor-and-patch group across 1 directory with 2 updates (PR #926)
- #860 feat: the hook line setup writes works in a session with no FORGER_PLUGIN_ROOT (PR #911)
- #877 feat: command files resolve the engine as the hook line does (PR #927)
- no ticket fix: a named job in Gates green matches a commit status named "<ci>: <job>" (PR #930)

## 0.5.0

### Added

- #764 feat: npx skills add offers an install skill and a setup skill, and the install pages show the three steps (PR #765)
- #800 feat: coverage counts the repository's own files by line and function, reports gaps per file, and can hold a floor (PR #827)
- #803 feat: the adapters are covered in full, with the real browser and process calls kept thin (PR #847)
- #804 feat: the checks, the tracker, the packs, the hooks and the remaining folders are covered in full (PR #848)
- #806 feat: the compiler refuses unused code, missing returns and loose optional properties (PR #849)
- #808 feat: a linter and a dead-code check run in the gates, with warnings as errors (PR #850)
- #807 feat: unchecked index access is counted, held by a ratchet, and brought to zero in the source (PR #854)
- #809 feat: a unit test that spawns, serves or fetches is seen by the no-network check (PR #855)

### Fixed

- #766 feat: the README's getting started section sits below install, and its warnings are the ones that still hold (PR #767)
- #768 feat: the README's install is three numbered steps, and its top links are install and getting started (PR #769)
- #770 feat: every diagram links to its own file, so a reader can open it at full size (PR #773)
- #771 feat: getting started begins after setup, and the install diagram spells the skills as they are typed (PR #774)
- #776 feat: getting started repeats the setup step, and every page shows per-harness commands in one table shape (PR #784)
- #780 feat: decision records and plans have indexes, built records say accepted, and shipped plans are archived (PR #786)
- #772 feat: the install skill installs the plugin in a harness that carries commands in one, so plan and work exist after the three steps (PR #775)
- #781 The concept and reference pages say what the code does (PR #789)
- #787 feat: the README states each step's common command first, with the per-harness table in a collapsed block (PR #788)
- #791 feat: a nightly workflow audits dependencies and the full history for secrets, and opens an issue when it finds something (PR #810)
- #777 feat: the install reference and getting started follow the README's three steps (PR #790)
- #779 feat: the about page uses the designed diagrams and agrees with the rest of the docs (PR #785)
- #792 feat: CI scans each pull request for secrets, lints the workflows, and pins every action by commit (PR #811)
- #812 feat: a worker receives only the variables it needs, never the engine's own credentials (PR #818)
- #815 feat: in a container sandbox, a pull request's setup and gates run inside the sandbox (PR #820)
- #814 feat: the hook judges what a command will run, however it is wrapped (PR #819)
- #795 feat: merge lands only the commit that was verified, on the configured base branch (PR #825)
- #799 feat: the install skill checks the commit it fetched against the release (PR #826)
- #817 feat: the changed-engine guard checks a plain copy of the engine against a hash taken at start (PR #828)
- #778 feat: the install skill and the setup command say what the code does, and example pages use the launcher (PR #831)
- #793 feat: static analysis runs on every pull request against a baseline of accepted findings (PR #833)
- #794 feat: the repository says how to report a vulnerability, who owns each area, and how dependencies are kept current (PR #834)
- #796 feat: branch and file names are quoted wherever the engine puts them in a shell command (PR #844)
- #797 feat: a refused command and a tracker or app credential never reach the event log in the clear (PR #845)
- #798 feat: the worker container drops its capabilities, and the verifier shares no cache with it (PR #846)
- #782 feat: each fact has one page that owns it, and no page narrates history or describes one machine (PR #851)

## 0.4.0

### Added

- #665 feat: the engine updates a green pull request that is behind its base, then verifies and merges it (PR #678)
- #666 feat: a merge run outside the engine records owner_merged, so the supervisor starts the loop again at once (PR #679)
- #671 feat: a cli folder for the owner's commands, with decide moved into it (PR #680)
- #667 feat: send-back returns an owner-review pull request to a worker, and orient flags a stranded owner-review label (PR #681)
- #669 feat: /forger:work starts the supervisor, which keeps the loops running after the session closes (PR #677)
- #668 feat: approve records the owner's approval of a ticket ahead of time, and the engine merges it once green and verified (PR #682)
- #670 feat: a supervised manager watches only while it holds an owner approval, and /forger:work writes down the owner's-word steps (PR #683)
- #673 docs: what forger lacks, and a draft record for a lead that proposes while the owner bets (PR #685)
- #689 feat: desk lists everything that waits for the owner, with evidence and the commands that answer it (PR #698)
- #690 feat: /forger:desk walks the owner through what waits and records each answer (PR #699)
- #691 feat: a triage skill slot turns a new report into drafted tickets and a drafted reply (PR #701)
- #692 feat: the umbrella check runs the accessibility audit when the ui pack is installed (PR #700)
- #707 docs: seeing the loop, serving the loop and input from an interface (PR #710)
- #705 feat: a worked example follows one ticket from the owner's request to the merge (PR #712)
- #706 feat: pipeline --mermaid prints a project's resolved pipeline as a diagram (PR #713)
- #686 docs: where a lightweight decision could speed up the loop (PR #688)
- #693 feat: the accessibility check has a keyboard pass (PR #702)
- #694 A change on a sensitive path needs a threat note in its pull request (PR #714)
- #695 feat: a built-in risk skill writes the threat note (PR #715)
- #696 feat: check journeys times each journey and fails one that got much slower (PR #717)
- #697 An example marked in the docs runs, and its output is the one shown (PR #718)
- #719 docs: accept ADR 0025, with the manager alone planning a bet's tickets (PR #716)
- #720 feat: a forger launcher gives the engine's command line one name (PR #721)
- #722 docs: what it takes for npx skills add to install a working forger (PR #723)
- #704 feat: README shows one picture of the path from a request to a merge, with the owner's decision points (PR #711)
- #726 An audit of the long docs says what is stale, repeated or contradicted, and proposes the clean-up (PR #728)
- #724 feat: npx skills add offers one forger skill that installs a working forger (PR #727)
- #725 feat: README and install guide lead with npx skills add (PR #730)
- #732 feat: a release writes its version into the install skill, so the skill fetches the release it ships in (PR #747)
- #737 feat: check docs compares the commands, flags, config keys and roadmap items a page names with the code (PR #752)
- #738 feat: check docs compares the pack, command and skill tables with the shipped files (PR #753)
- #746 feat: check docs flags transient and repeated text in the long pages (PR #761)

### Fixed

- #729 feat: the supervisor's restart limit counts starts with no progress (PR #731)
- #733 feat: the numbered pages name the labels, skill files and statuses the code has (PR #748)
- #734 feat: the reference pages list the commands, config keys, setup flags and pack opinions that ship (PR #749)
- #735 feat: the worked example runs the pipeline command it shows (PR #750)
- #736 feat: every page says the engine's command one way (PR #751)
- #739 feat: getting started is one path, with one table for the harnesses (PR #754)
- #740 feat: the loop page keeps the loop, and its engine parts move to the reference (PR #755)
- #741 feat: the supervising page keeps the supervisor, the session and the approval table (PR #756)
- #742 feat: the refining page asks the questions and the reference holds the measure detail (PR #757)
- #743 feat: the packs page has one short section a pack, and the long command rows become sections (PR #758)
- #744 feat: engine development is a section of the engine reference (PR #759)
- #745 feat: finished plans move to an archive folder (PR #760)

## 0.3.0

### Added

- #610 feat: a soft file-length indicator that asks for a split-or-keep decision (PR #626)
- #590 feat: the session is the manager, the supervisor is a process: terms, decision record and product brief (PR #632)
- #611 feat: each run records the seconds of its build, checks, verify and merge phases (PR #636)
- #612 feat: report has a cycle-time section, with the commands a run repeated (PR #637)
- #617 feat: tracker.loop_logins names other accounts whose pull requests are the loop's own (PR #638)
- #642 feat: setup fills may_import from the workspace graph and prints the structure rules it left off (PR #648)
- #644 feat: deps --plan names the newest stable version old enough for each dependency (PR #649)
- #565 feat: the set-aside halt reads its reasons, and recover knows it (PR #627)
- #643 feat: setup freezes folders over the limit and guards folders that are server-only (PR #650)
- #600 feat: verify takes a criterion from the head's passing checks when the config says CI proves it (PR #629)
- #591 feat: the approval table answers for the manager or the supervisor (PR #633)
- #602 feat: check ticket refuses a missing path, an after-merge criterion and an unexplained effort:large (PR #630)
- #601 feat: verify summarises generated and binary files in place of reading them (PR #652)
- #592 feat: supervise --once takes one tick over each loop with no AI (PR #653)
- #593 feat: supervise --repos runs as a long-lived supervisor with a lease per loop and a restart guard (PR #654)
- #614 feat: a decline names the parts of a split and split files them as drafts (PR #658)
- #615 feat: verify starts while the checks run and waits for them only for the criteria that need them (PR #656)
- #603 feat: check ticket refuses a guard whose reach goes beyond the files its ticket names (PR #657)
- #594 feat: the supervisor tells the owner, at once for a halt and as a digest for the rest (PR #655)
- #595 feat: supervise --unit prints how to keep the supervisor alive, and status and orient say who holds the loop (PR #660)
- #613 feat: check ticket warns for a ticket with many criteria, and the guide states one capability per ticket (PR #661)
- #616 feat: verify keeps each criterion's judgement, so a second attempt judges only the rest (PR #662)
- #640 feat: a merged structure review files its drafted tickets, and check drafts holds their shape (PR #659)
- #641 feat: no new structure review while the last one's tickets are open, and a later one restates them (PR #663)
- #645 feat: deps --file turns the dependency plan into queued tickets, within a cap (PR #664)
- #646 feat: the dependency pass lets an advisory fix skip the cooldown, and closes bot pull requests it superseded (PR #672)
- #647 feat: a lockfile change needs a reason, and setup names a dependency bot's cooldown setting (PR #674)

### Fixed

- #578 feat: a Jira write answered with no body is an answer, not a failure (PR #587)
- #579 feat: every ticket read goes through the configured tracker, so verify and merge work with Jira (PR #588)
- #564 feat: a continuous run waits out any failed backlog read, and a dropped connection counts as unreachable (PR #589)
- #580 feat: a ticket closed by a commit on the base is completed, and backlog names closed tickets that hold others (PR #605)
- #581 feat: only the latest run of a check counts, so a superseded cancelled run halts nothing (PR #607)
- #582 feat: the engine verifies and merges a ticket's open green pull request before it starts a worker (PR #618)
- #583 feat: a running engine takes a set-aside ticket again once decide answers it (PR #621)
- #584 feat: network git commands have a time limit, and a fetch that fails at placement is waited out (PR #622)
- #585 feat: the engine closes a ticket whose pull request merged into a base that is not the default branch (PR #623)
- #597 feat: an unedited delivery check is not configured, not failed (PR #624)
- #598 feat: a run is merged only when its own work merged, and a decline stays a decline (PR #625)
- #599 feat: verify matches a cited cd into its own copy, and notes cut output only where it applies (PR #628)
- #586 feat: verify prints no error for a baselines manifest missing on the base (PR #631)
- #596 feat: check arch does not read import-shaped text inside a string as an import (PR #634)
- #604 feat: an engine stopped by a signal is an event, and status flags a release with cancelled checks (PR #635)
- #619 feat: README shows one default install, a block per other harness and when not to use forger (PR #639)
- #620 feat: install and getting started keep a short main path, with each harness and detail in a collapsible block (PR #651)

## 0.2.0

### Added

- #266 feat: the nearest .forger/ inside a repository wins, for monorepos (PR #276)
- #272 feat: install and start forger from any supported harness (PR #279)
- #273 feat: guards for every harness: the refused commands are refused in OpenCode, Codex and Copilot too (PR #280)
- #274 feat: the engine enforces the run's spend limit in every harness that reports usage (PR #281)
- #284 feat: README claims only the harnesses proven by a real run (PR #289)
- #285 feat: a spend limit for OpenCode and Codex from their own usage output; Copilot logs that it has none (PR #290)
- #305 feat: ADR 0019 proposes workers run in a sandbox behind an adapter (PR #314)
- #306 feat: the Sandbox seam, with a host backend that runs workers as today (PR #315)
- #307 feat: a docker sandbox, one container per worker that clones origin and mounts nothing from the host (PR #316)
- #308 feat: credentials for a sandboxed run, one scoped GitHub token and an api key or subscription token for the model (PR #317)
- #310 feat: the verifier runs in the sandbox with a read-only token and a headless browser in the base image (PR #318)
- #309 feat: resource limits in the docker sandbox, and a timeout stops then removes the container (PR #322)
- #332 feat: screenshots that render where the owner reviews, a narrowest-viewport warning, a screenshots branch and type floors (PR #358)
- #457 feat: measure reports the calls the worker's hook refused, by rule and by ticket (PR #463)
- #459 feat: setup --upgrade names the checks that fail after it (PR #465)
- #472 feat: an engine call in a worker's instructions runs from the engine that started it (PR #476)
- #473 feat: the engine starts each worker with its own copy of the plugin, where the harness can load one for a session (PR #477)
- #474 feat: each pick records whether the worker's commands came from the engine, and the comparison report refuses a period where they did not (PR #478)
- #496 feat: a /forger:update command carries a set-up repository through an update (PR #497)
- #483 feat: report lists the process changes merged since the last comparison of two replays and recommends a replay (PR #498)
- #485 feat: a tracker port with GitHub as its first adapter, and the reads of a ticket's text go through it (PR #499)
- #486 feat: hand-backs and the loop's labels go through the tracker port (PR #500)
- #487 feat: what the engine files and the halt signal go through the tracker port (PR #518)
- #488 feat: the supervisor's reads of the tracker go through the tracker port (PR #519)
- #489 feat: the reads and the link made by a GraphQL query go through the tracker port (PR #520)
- #490 feat: each question about the tracker kind gets a name, and two rules keep the port whole (PR #521)
- #491 feat: Atlassian Document Format to and from ticket markdown (PR #522)
- #523 feat: the config takes the tracker kind jira, and the loop reads its backlog from a Jira project (PR #527)
- #524 feat: the Jira adapter of the tracker port, the three status moves and the halt signal (PR #528)
- #525 feat: the worker's side of a Jira tracker - work ticket, the key in the pull request's title, and the tracker-site hook rule (PR #529)
- #526 feat: setup, check and the documents for a Jira tracker (PR #530)
- #548 feat: a release command - the next version from what merged, written by a release ticket the loop builds (PR #550)
- #549 feat: a merged release is tagged and published by a workflow, with release --notes for its text (PR #551)

### Fixed

- #1 feat: engine timeouts end the whole worker and always leave a log (PR #14)
- #2 feat: engine decides each run's outcome from git, not exit codes (PR #15)
- #3 feat: Backlog interface with the file implementation, and backlog --json (PR #16)
- #4 feat: GitHub Issues as the backlog (PR #17)
- #8 feat: docs check enforces punctuation and the scrub rules (PR #18)
- #5 feat: engine tells infrastructure errors from worker failures and keeps HALT honest (PR #19)
- #6 feat: one engine at a time, orphan close-out, and machine-readable status (PR #20)
- #7 feat: forger stands alone, with no third-party skill collection (PR #21)
- #9 feat: complete the failure catalogue and roadmap (PR #23)
- #22 feat: docs check rejects the leftover third-party tracker doc and skill references, and they are removed (PR #24)
- #10 feat: setup installs forger's opinions into a project as files it owns (PR #26)
- #25 feat: bring your own skills - pluggable skill slots with a collection preset (PR #27)
- #13 feat: document forger with Mermaid diagrams of its concepts (PR #28)
- #11 feat: /forger:work supervises from facts - orient, report, approval and event-file commands (PR #29)
- #12 feat: /forger:retro and the measures it runs on (PR #31)
- #30 feat: supervisor reads the loop's checkout through a read-only facts command (PR #32)
- #34 feat: opinion packs with manifest, registry and lock (PR #46)
- #35 feat: one check command for every installed pack, with recorded waivers (PR #47)
- #41 feat: docs pack - links, images, diagrams and glossary terms checked (PR #48)
- #38 feat: architecture pack with the dependency rule enforced by check arch (PR #49)
- #39 feat: check decisions - a new dependency or layer-map change leaves an ADR behind (PR #50)
- #45 feat: safety pack - added secrets and stored-shape changes without tests checked by check safety (PR #51)
- #40 feat: testing pack - fixes come with tests, unit tests stay off the network, coverage never drops (PR #53)
- no ticket chore: the loop's worker is forger:auto-ticket (PR #54)
- #55 feat: the backlog read stays within GitHub's rate limit, and a rate limit waits instead of failing (PR #59)
- #52 feat: CI runs the loop's own gates, and the worker merges only when CI allows it (PR #60)
- #57 feat: engine source organised by domain, with a README per folder and the layer in the path (PR #61)
- #56 feat: any model, any harness - forger names roles, not models (PR #62)
- #58 feat: the architecture pack keeps pack structure - a README per pack, imports through its entry (PR #63)
- #36 feat: pack upgrade keeps the project's refinements and delivers forger's lessons (PR #64)
- #42 feat: UI pack - screenshots from a command, required when UI changes (PR #66)
- #43 feat: UI pack - accessibility and design tokens checked (PR #67)
- #44 feat: UI pack - a design slot with a built-in wireframe step (PR #75)
- #68 feat: spike - a spec pack backed by SLCR keeps requirements checked (ADR 0007) (PR #77)
- no ticket chore: add the brand sheet as the source for forger's logo and images (PR #83)
- #76 feat: a red merge is a failure the engine catches, and merging goes through a tool that waits for CI (PR #85)
- #69 feat: spike - the engine picks the ticket and the worker builds it or declines on the record (ADR 0008) (PR #90)
- #65 feat: forger's files live in .forger/ and the harness is an adapter (PR #91)
- #70 feat: spike - an independent verifier checks acceptance before merge (ADR 0010) (PR #98)
- #37 feat: packs --detect suggests packs from repo facts (PR #99)
- #71 feat: spike - more than one worker at a time, scheduled around conflicts (ADR 0011) (PR #105)
- #72 feat: spike - a sample product repository proves forger off itself (ADR 0012) (PR #110)
- #74 feat: spike - measures report cost and rework per merged ticket (ADR 0013) (PR #116)
- #84 feat: brand assets as SVG sources with generated PNGs and favicon, used in the README (ADR 0014) (PR #117)
- #73 feat: spike - loop state that does not live on one laptop (ADR 0015) (PR #125)
- #92 feat: Codex and Copilot harness adapters, commands installed as repository skills (PR #126)
- #86 feat: outcome decider holds a run to the engine pick (ADR 0008 table) (PR #127)
- #87 feat: the prompt names the engine's pick, and the worker builds it or declines (ADR 0008) (PR #128)
- #88 feat: decline command records why the pick cannot be built, relabels it, and halts on repeated declines (ADR 0008) (PR #129)
- no ticket chore: this repository keeps forger's files in .forger/ (PR #130)
- #78 feat: coverage gaps as an explicit state in check results, with modality-to-severity mapping (ADR 0007) (PR #132)
- #79 feat: spec pack with a normalized requirement report, a pure decision core and check spec (ADR 0007) (PR #133)
- #80 feat: spec pack slcr provider: check, query and slice parsed into the normalized report (ADR 0007) (PR #134)
- #135 feat: decline verifies its relabel, and setup creates the labels the loop relies on (PR #136)
- #89 feat: measures report the share of off-pick and declined runs, and the failure catalogue gains the override entry (ADR 0008) (PR #137)
- #93 feat: verdict schema and validator, a verifier's output as a pure, checked record (ADR 0010) (PR #138)
- #94 feat: verify command, a fresh-context verifier reads the criteria, the diff and the gate result and records a verdict per head commit (ADR 0010) (PR #139)
- #95 feat: merge refuses without a current passing verdict, and an unverified merge halts the loop (ADR 0010) (PR #140)
- #96 feat: bound the verify loop, rounds then a needs-human hand-over naming the criteria at fault (ADR 0010) (PR #141)
- #97 feat: mechanical criteria skip the verifier, measures report blocked and later-failed verification, catalogue gains self-certified acceptance (ADR 0010) (PR #142)
- #100 feat: pure scheduling rule, which tickets may run together (ADR 0011) (PR #143)
- #101 feat: worktree per worker and a rebase-before-push command (ADR 0011) (PR #145)
- #102 feat: loop state holds in-flight runs and status reports each (ADR 0011) (PR #146)
- #103 feat: run workers side by side behind a parallelism setting that defaults to 1 (ADR 0011) (PR #147)
- #104 feat: measures for parallel workers - merges per hour by parallelism, conflict rate and pairs, rework, verdict mix (ADR 0011) (PR #152)
- #151 feat: spike - the pipeline is data, resolved per ticket from a flavour (ADR 0016) (PR #159)
- #148 feat: skill slots run any collection unattended - file slots, collection aliases, unattended preamble and forbid list (ADR 0002) (PR #160)
- #149 feat: three more skill slots - risk, pr_body and retro, with a pure PR body validator and a pr-body command (PR #161)
- #108 feat: comparison report for two forger versions - five measures as one JSON report, a per-measure diff, and rework and owner-intervention inputs on measure (PR #163)
- #162 feat: a dependency written under Blocked by is a dependency the engine sees - body parsing, mismatch anomalies, link-blockers command (PR #164)
- #111 feat: match CI rounds to GitHub tickets in measure - branch to ticket id, budget_cap_usd (PR #165)
- #112 feat: session cost per ticket from the transcript - pure cost function over usage records and a price table, session id in the work log, cost_usd in measure (PR #166)
- #113 feat: record the pick, approvals asked and halts cleared as events - recorded kinds beside the terminal ones, skipped by the terminal readers (PR #167)
- #114 feat: rework and escaped defects per merged ticket - pure function over merged PRs, reverts, bug issues and pick events, wired into measure (PR #168)
- #115 feat: the owner's report carries cost per merged ticket, rework rate, escaped defects and owner interventions - pure report-measures over measure (PR #169)
- #131 feat: check decisions judges the layer map and manifests by content (PR #170)
- #171 feat: the owner report matches the facts - rework from changed lines, unknown interventions and cost with reasons, waiting on you from labels and ADRs, merges for the period (PR #172)
- #144 feat: the verifier's verdicts no longer make the working tree dirty - verdicts path joins the engine's own paths, setup ignores it (PR #173)
- #118 feat: pure homeOf(path) names the home of every forger file - main, state, tracker or local - with every OWNED entry covered by a test (PR #174)
- #119 feat: pure decideLease(lease, self, now) - acquire, renew, refuse or take over an expired lease, naming the previous holder (PR #175)
- #120 feat: StateStore port with local and state-branch adapters (PR #176)
- #121 feat: status, orient, report and measure read through the StateStore - --from branch reads a clone's state branch, missing logs and transcripts are reported as not on this machine (PR #177)
- #122 feat: HALT as the halted label on a pinned loop issue (PR #178)
- #123 feat: migrate --state moves state and events to the state branch, split by day, without losing history (PR #179)
- #124 feat: state.home setting switches a loop to the state branch, with the lease held while it runs (PR #180)
- no ticket chore: loop state on the forger-state branch and two workers (PR #182)
- #187 feat: the verifier's verdict is the forger/verify commit status, required on the base branch so GitHub refuses a hand merge (PR #201)
- #192 feat: hooks refuse what a worker is only asked not to do (PR #202)
- #153 feat: the pipeline as data, a default definition, a project overlay and pipeline --json over today's slots (PR #203)
- #154 feat: output contracts per skill slot, contract --slot validates a slot's result (PR #204)
- #205 feat: a parallel start no longer loses the prompt or counts git progress as failure (PR #211)
- #156 feat: flavours - ordered skill candidates per slot with conditions, picked by config (PR #212)
- #157 feat: forger's own review, test_first and diagnose skills out of the box, resolved as built-in files (PR #214)
- #155 feat: a run stores its resolved pipeline plan and the commands read their stage's slots from it (PR #216)
- #150 feat: community skill collections as flavours, one page each, and the factory page (PR #215)
- #218 docs: catalogue the failures from the demo week (PR #219)
- #217 feat: the last completion signal is the claim, a stop reason is the text after its tag, and a merged run never halts on a stop (PR #221)
- #181 feat: with nothing workable the engine ends blocked on the owner, spawning no agent and writing no HALT (PR #222)
- #183 feat: the project root is the git top-level, never home, and a bare .claude is not a legacy root (PR #223)
- #184 feat: setup writes gates with no personal path (PR #224)
- #189 feat: the verifier checks changed screenshots against the ticket's UI states (PR #225)
- #190 feat: the verifier works in a writable copy with dependencies installed (PR #226)
- #193 feat: the engine checks the evidence behind each met criterion, and cannot_tell names what was missing (PR #227)
- #229 feat: test evidence cited as 'describe > test' checks out, and logged runs report passed tests (PR #237)
- #198 feat: the engine recovers halts with a known, checkable recovery, starting with verified hand merges (PR #239)
- #208 feat: check docs holds every README to the measurable rules of Simplified Technical English (PR #240)
- #241 feat: verdicts have one home in the main checkout, so a verified merge from a worktree does not halt as unverified (PR #242)
- #213 feat: a stopped engine releases the state-branch lease, a dead local holder is taken over, and orient reads the lease (PR #243)
- #220 feat: verify finds a PR's ticket from its closing reference, or verifies against an Acceptance section in its body (PR #244)
- #230 feat: plan detects creative intent and runs a creative-brief round, recording the brief verbatim (PR #245)
- #231 feat: screenshot --capture records a scripted interaction as video, and an updated capture counts as UI evidence (PR #246)
- #232 feat: a prototype slot builds contrasting throwaway concepts before tickets on creative work (PR #247)
- #233 feat: a creative pack adds a style frame for the design slot, brief-fit and juice ticket sections, and no style-locking tests (PR #248)
- #234 feat: a critique slot scores a visual change against the verbatim brief and files ranked polish tickets (PR #249)
- #238 feat: orient and run flag a base branch behind origin, and a refused state-branch write names the GitHub identity (PR #250)
- #107 feat: replay files a stored owner request set as issues in order with their blockers (PR #251)
- #158 feat: evals for slot skills - fixtures per slot and eval --slot scoring a skill on the same cases (PR #252)
- #185 feat: packs --detect finds tests and docs on Bun and Python repositories (PR #253)
- #186 feat: setup says when the testing pack's lcov report is missing and how to produce it (PR #254)
- #197 feat: setup is tested against sample projects in CI (PR #255)
- #191 feat: screenshots of named UI states with steps declared in ui.json (PR #256)
- #194 feat: UI states carry mechanical assertions that screenshot and check ui --states enforce (PR #257)
- #195 feat: approved screenshot baselines; a visual change beyond tolerance needs the owner's re-approval (PR #258)
- #199 feat: one watch and one report across several loops, with mid-run events (PR #259)
- #207 feat: failure catalogue statuses come from the tracker, with struck-through fixed entries, a generated index and a docs check (PR #260)
- #235 feat: toy-first slicing for creative work and a faithful-but-flat failure entry (PR #261)
- #196 feat: check ticket refuses acceptance criteria that cannot be checked (PR #228)
- #262 feat: cover check ticket, ticket-check and the pre-pick refusal; single checks apply waivers (PR #263)
- #209 feat: the root README is a launch pad; philosophy in ABOUT.md, reference in docs/reference (PR #265)
- #264 feat: an open outside PR for a ticket holds the pick and shows as an anomaly in backlog and orient (PR #267)
- #268 feat: verify and critique check out under the state directory and clean up; out of space is an infrastructure error (PR #269)
- #271 feat: README links carry titles and section headings an emoji; the docs check allows a heading emoji (PR #278)
- #210 feat: every pack README meets the README rule and the README waivers are gone (PR #282)
- no ticket Update funding information in FUNDING.yml (PR #277)
- #283 feat: run refuses to start on a red hooks gate and names setup; setup writes a relocatable hook command (PR #287)
- #286 feat: failure catalogue credits #238 and adds the stale-branch coverage entry (PR #291)
- #288 feat: the read-only rule judges the repository a command acts on; heredoc bodies and quoted expected output are data (PR #292)
- #297 feat: failure catalogue is an Open table and a Fixed table, each row linking its issues, with no per-entry history (PR #299)
- #298 feat: roadmap lists only unfinished work, each item linking its issue; check docs fails an item with none (PR #304)
- #303 feat: docs and ADRs state general reasons, never one person's setup (PR #313)
- #293 feat: a ticket counts as completed only from the tracker and a merged PR, never the working tree (PR #319)
- #294 feat: a timed-out run's log names the branch, last commits and PR state (PR #320)
- #295 feat: the worker is told its deadline and gets a grace period before the kill (PR #321)
- #296 feat: run --detach starts the engine as a restarting container, or in a new session on the host (PR #323)
- #324 feat: a PR that fixes a catalogue failure moves its row to Fixed, and check docs accepts it on the ticket's own branch (PR #325)
- #326 feat: engine CLI reference as a table per group, one row per command, enforced by a test (PR #328)
- #327 feat: getting started names the harness for every sample command (PR #329)
- #330 feat: resume requires a cause or a not-a-defect reason, recorded with the failure (PR #331)
- #333 feat: docker sandbox has no built-in image; sandbox_image, sandbox_engine_image, check sandbox, forger copied in (PR #335)
- #334 feat: sandbox samples under examples/sandbox built by CI and never published, a Run sandboxed guide, ADR 0019 amended (PR #336)
- #337 feat: decide <n> records the owner's answer under the ticket's Decisions section and clears a halt on that ticket (PR #346)
- #338 feat: tickets list the guarantees they must keep: a Guards section, a guards config and facts --guards (PR #347)
- #342 feat: UI evidence in every locale, right-to-left included, and before and after side by side with screenshot --before (PR #348)
- #339 feat: a ticket says who merges: when green, or owner reviews, which opens the PR and moves on without halting (PR #349)
- #340 feat: a ticket's Probe runs before its worker starts; a failed probe hands the ticket back without spending a run (PR #350)
- #343 feat: check guards fails a diff that loosens a guard, deletes a guard or test file or skips a test unless the ticket's Decisions name it (PR #351)
- #341 feat: check ticket fails two open tickets that share a footprint with no blocker or Sequencing line (PR #352)
- #344 feat: a conflict stop gives the constraint, the measured gap, options with trade-offs and one recommendation (PR #353)
- #345 feat: measure reports a text's worst-case fit across viewports, locales and text scales; check ticket warns on an absolute UI rule with no measured number (PR #354)
- no ticket docs: drop the finished opinion-pack, creative and harness plans from the roadmap, and order the spec pack trial before its provider (PR #356)
- #355 feat: check ticket's overlap comparison passes owner and repo as gh fields and reports a gh failure on its warning line (PR #357)
- #359 feat: check structure with folder, prefix, name, frozen and shim rules and a ratchet baseline (PR #366)
- #360 feat: check structure guards server files, browser files importing server files, declared boundaries with external lists, and import cycles (PR #367)
- #363 feat: tickets name where new code goes: a Placement section, and check ticket refuses a flagged folder without the move or a structure blocker (PR #368)
- #362 feat: workers place code by feature: a Structure section in the process template and the auto-ticket placement rules (PR #371)
- #369 feat: work rebase names the force-with-lease push as next when it rewrites the branch, and auto-ticket says to use it (PR #372)
- #361 feat: the structure pack is on by default: setup installs it, --upgrade adds it, and the baseline makes an existing repo start green (PR #370)
- #364 feat: the loop files one whole-repo structure review after enough merges or baseline entries (PR #373)
- #365 feat: record the lesson that structure decays between tickets, the patterns, and the rules that prevent it (PR #374)
- #375 feat: the engine decides Gates green from the PR head's CI checks and never asks the verifier model (PR #376)
- #377 feat: forger runs its own structure check: the pack, forger's config with frozen engine src and layer boundaries, and the baseline (PR #378)
- no ticket docs: plan from merged tickets to working apps (PR #379)
- no ticket docs: record the owner decisions in the working-apps plan (PR #380)
- #381 feat: check records each opinion's result per ticket, so what a rule costs can be measured (PR #397)
- #383 feat: a safety opinion fails the gates when the project's dependency audit finds a vulnerability (PR #398)
- #382 feat: check ticket warns when every criterion checks text (PR #396)
- #384 feat: the import rules report a gap for source they cannot read, never a pass (PR #399)
- #389 feat: a worker's stop sets its ticket aside and the loop goes on (PR #400)
- #385 feat: a journeys pack names what a person must be able to do and check journeys runs it (PR #402)
- #386 feat: a product brief the planner reads: who the app is for, what they must do, how success shows (PR #403)
- #387 feat: measure reports the share of merged tickets that changed a journey against the share that did not (PR #404)
- #388 feat: budgets as ratchets: any command that prints a number gets a baseline that only moves the good way (PR #405)
- #390 feat: the default stack is Bun and TypeScript: setup in an empty repository builds a running skeleton (PR #406)
- #391 feat: measure --opinions reports how often each opinion fails and how those failures end (PR #407)
- #392 feat: a way down the ladder: retro demote drafts the demotion or removal of an opinion that does not earn its place (PR #408)
- #393 feat: a delivery pack: the project's own commands to deploy, check and roll back a build, with the ADR (PR #409)
- #394 feat: after a merge the engine runs the delivery check, files a P0 issue when it fails, and rolls back when configured (PR #410)
- #395 feat: the loop files a periodic access review: who can read and change whose data (PR #411)
- #412 feat: forger's own install is at the plugin's pack versions, and a test fails when it falls behind (PR #418)
- #413 feat: forger audits its own dependencies in its gates (PR #417)
- #415 feat: forger holds its count of docs warnings as a budget (PR #420)
- #414 feat: forger names its first journey: set up a repository and pass its gates (PR #419)
- #416 feat: decision records keep distinct numbers: check decisions fails on two records with one number (PR #421)
- #422 feat: a command the verifier ran and passed checks out as evidence, whatever folder or shell wrapper it used (PR #430)
- #425 feat: a regression guard finds its cases by scanning for the pattern, never from a list of files (PR #432)
- #424 feat: the delivery guide shows a smoke check: wait for the deployed commit, then request the public addresses (PR #434)
- #425 feat: run brings the base branch up to date itself before its first pick (PR #435)
- #431 feat: setup reports a runtime file that git tracks, with the command that stops tracking it (PR #436)
- #437 feat: check docs fails on an Open row whose only open issue is the branch's ticket once it has a PR; catalogue --update moves it (PR #439)
- #428 feat: nothing-personal accepts addresses under domains reserved for testing (PR #440)
- #423 feat: the verifier's prompt says whether its copy was set up, and verify warns when the gates name no install step (PR #433)
- #427 feat: verify installs the lockfile's frozen dependencies by default and records the setup that ran (PR #441)
- #438 feat: verify keeps its command log beside the verdict when the verdict is not a pass (PR #442)
- #429 feat: a failed gate is run once more; a pass on the rerun is recorded as flaky and gets its own ticket (PR #443)
- #446 feat: the command log keeps every test result line of a long output and says when output was cut (PR #448)
- #447 feat: every file the lock names is tracked by git, so setup run again writes nothing (PR #449)
- #444 feat: the worker's hook refuses a call that enters or writes to the loop's checkout outside the worker's worktree (PR #450)
- #445 feat: verify and merge refuse to run from an engine with uncommitted changes (PR #451)
- no ticket Update Buy Me a Coffee link in FUNDING.yml (PR #401)
- #452 feat: the worktrees folder is a per-run file: setup ignores it and orient does not count it as a change (PR #454)
- #453 feat: a refusal for a changed engine waits, then halts the loop, and sets no ticket aside (PR #455)
- #461 feat: measure counts a run as covered by any recorded event, and the comparison report says when owner interventions are unknown (PR #462)
- #458 feat: the comparison report gives the spend per merged ticket, not the budget cap (PR #464)
- #466 feat: a ticket with more blockers than a page has the rest read, and no longer stops the backlog read (PR #467)
- #475 feat: setup records the repository's own default branch as the base branch (PR #479)
- #480 feat: verify and merge refuse a worker that runs them from another engine than the one that started it (PR #493)
- #481 feat: verify reads vitest and Playwright result lines as test evidence, and a skipped test never counts (PR #494)
- #482 feat: a hook that cannot run refuses a worker's call, and check hooks reports a hook line that fails open (PR #495)
- #501 feat: an unreachable tracker or state branch is waited out, and a run that ends always writes a terminal event (PR #503)
- #504 feat: a pick whose ticket's worktree is already there uses it, so a worktree a dead engine left never halts the loop (PR #505)
- #502 feat: a dead engine's run in a worktree is closed out from that worktree, so an old branch in the main checkout never marks it merged (PR #506)
- #507 feat: a worker's hook runs the engine that runs the loop, not the copy it is editing (PR #508)
- #509 feat: the state store keeps its temporary files under the state directory, and a write that fails there is a refused push (PR #510)
- #511 feat: the install guides lead with GitHub as the plugin's source, and keep the local checkout for developing forger (PR #513)
- #514 feat: a ticket's branch left with no commit of its own starts again from the base (PR #516)
- #512 feat: a halt reason posted to the tracker names no absolute path (PR #517)
- #532 feat: a commands gate - run refuses to start while a harness's command file is missing, ignored or untracked, and check and setup say which (PR #534)
- #515 feat: uncommitted work of a run that stopped is kept as a commit on the ticket's branch before its worktree goes (PR #537)
- #533 feat: the command files setup writes for a harness hold no path, only the variable that names the plugin's folder (PR #538)
- #531 feat: a verifier may work in its own copy and nowhere else in the loop's checkout (PR #539)
- #540 feat: verify reads the verdict from the verifier's words, under a harness that prints an event stream too (PR #543)
- #541 feat: a models gate - run does not start on a model the harness cannot take, and check and setup say which (PR #544)
- #542 feat: a worker that fails to start is recorded with its model and the harness's own error (PR #545)
- #546 feat: the engine loads no package - brand rendering moves to a tool of the repository (PR #547)
