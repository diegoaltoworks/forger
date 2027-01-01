import {
  formatReport as formatCheckReport,
  formatSummary,
  formatViolations,
  MissingInputError,
  MISSING_INPUT_EXIT,
  runArchCheck,
  runChecks,
  ticketLookup,
  appendCheckRecords,
  applyWaivers,
  loadWaivers,
  coverageExclusions,
  coverageGaps,
  runCoverageCheck,
  runDecisionsCheck,
  runGuardsCheck,
  runDocsCheck,
  runDocsWarnings,
  runCommandsCheck,
  runModelsCheck,
  runHooksCheck,
  runBudgetsReport,
  runDeliveryCheckOutput,
  classifyGaps,
  runJourneysCheck,
  updateJourneyTimes,
  updateBudgetsBaseline,
  runSafetyCheckOutput,
  runSpecDecision,
  runStructureCheck,
  runCiCheck,
  updateCiBaseline,
  writeCiBaseline,
  updateStructureBaseline,
  writeStructureBaseline,
  loadUiConfig,
  runA11y,
  runTestsCheck,
  runStatesCheck,
  draftsProblems,
  parseDrafts,
  runUiCheck,
  updateCoverageBaseline,
} from '../checks';
import {checkContract, containerFlags, ownerTokenWarning, contractItems, formatContract, repoKey, resolveSandboxImage} from '../adapters';
import {existsSync, readFileSync} from 'fs';
import {resolve} from 'path';

import {jiraSettingsOf, loadConfig} from '../config';
import {checkSequencing, footprintWarning} from '../backlog';
import {WORKER_ITERATION_VAR, WORKER_ROLE_VAR, WORKER_TICKET_VAR, checkTicketText, criterionOptions, hasNotSplit, placementProblems, reachFindings, repoTree, sizeProblems, draftAcceptanceRule, openTickets, loopRootOf} from '../loop';
import {placementContext} from './placement-context';
import type {CommandRunner, Harness, Tracker} from '../ports';
import {UiInfrastructureError} from '../ports';
import {harnessOfRoot} from './harness-of';
import {commandFilePaths} from '../packs';
import {formatTrackerLines, trackerLines} from '../tracker';
import type {Command} from './command';
import {specProvider} from './spec-provider';

/** The ticket and iteration of the worker running this command; null outside one. */
function checkWorker(env: Record<string, string | undefined>): {ticket: string; iteration: number} | null {
  const ticket = env[WORKER_TICKET_VAR];
  const n = Number(env[WORKER_ITERATION_VAR]);
  return ticket ? {ticket, iteration: Number.isInteger(n) && n >= 0 ? n : 0} : null;
}

const exitOf = (e: unknown): number => (e instanceof MissingInputError ? MISSING_INPUT_EXIT : 1);

const SINGLE = {hooks: (root: string) => runHooksCheck(root, harnessOfRoot(root)), docs: (root: string, run: CommandRunner, tracker: () => Tracker, help: Record<string, string>) => runDocsCheck(root, run, undefined, ticketLookup(tracker()), help), arch: runArchCheck, decisions: runDecisionsCheck, guards: (root: string, run: CommandRunner, tracker: () => Tracker) => runGuardsCheck(root, run, tracker()), tests: runTestsCheck, coverage: runCoverageCheck, ui: runUiCheck};

function commandPathsOf(pluginRoot: string, harness: Harness | undefined): string[] {
  return harness ? commandFilePaths(pluginRoot, harness) : [];
}

export const check: Command = {
  name: 'check',
  needs: 'root',
  flags: ['json', 'summary', 'update', 'states', 'baseline', 'slower', 'uncovered', 'files'],
  help: `  check [--json | --summary]
                   Run every check the installed packs declare, apply .forger/waivers.json,
                   exit non-zero on any unwaived violation; --summary prints the CI job
                   summary in markdown. With the ui pack it serves the app and runs the
                   a11y audit; without a browser, axe-core or the app that is a gap
  check decisions [--json] Fail on a new dependency or layer-map change with no ADR in the diff
  check guards [--json]    Fail when the diff loosens a guard, skips or deletes a test and the ticket's Decisions do not name it
  check hooks [--json] Fail when the hook policy is missing or drops a default rule without a waiver, or the harness's settings do not run the hook
  check commands [--json] Fail when a command file the harness reads from the repository is missing, ignored by git or not tracked; a worker runs from the base branch and would not have it
  check models [--json] Fail when a model the config can pick is not in the form the harness takes (a harness that says nothing is not checked); reads no catalogue (run does)
  check safety [--json] Fail on an added secret or a stored-shape change with no test; a lockfile change with no reason warns on stderr, and fails when .forger/safety.json sets "lockfile_change": "fail"
  check delivery [--json] Validate .forger/deliver.json (check required, commands non-empty, timeouts positive); runs none of the commands; the pack's placeholder check is not configured: a gap, not a pass (with --json on stderr)
  check journeys [--json] [--update [--slower]] Start the app, run each journey in .forger/journeys.json and fail on one that exits non-zero or is slower than its record in .forger/journeys-baseline.json by more than time_tolerance at each of three measurements; no journey named, or none recorded, is a gap; --json adds each journey's seconds; --update records new and faster times and refuses a slower one unless --slower
  check budgets [--json] [--update] Run each command in .forger/budgets.json and fail on a number worse than its recorded one, an output that is not a number or a failing command; a budget with "members" is a set, one number per member and a total, and a member with no measurement fails; a budget with no record is a gap; --update records new and better numbers, refuses a worse one and drops a member no longer listed; --json adds each number
  check tests [--json] Fail on a fix with no test, or a unit test that imports a network or process module
  check coverage [--json] [--update] Fail when line or function coverage drops below the baseline, or a file misses the coverage_floor of .forger/testing.json; excluded files are listed on stderr; --update raises the baseline
  check coverage --uncovered PATH  Print the uncovered lines plus the functions never called over the files under PATH
  check coverage --files           List each file below full coverage with its line and function counts
  check ui [--json] Fail when a branch changes UI files and updates no screenshot under docs/screenshots/, or a UI file holds a raw colour literal
  check ui --states [--json] Serve the app, load every named state at every viewport and theme, and fail on a state assertion in ui.json (console errors, not_blank, in_viewport, visible, hidden, colour, fits); exit 2 when Playwright or the app is unavailable
  check a11y [--json] Serve the app and fail on serious or critical axe violations on every route, viewport and theme (exit 2 when Playwright, axe-core or the app is unavailable)
  check spec [--json] Fail when a requirement the issue names is unsatisfied or a MUST regresses; the slcr binary is the provider; none is a gap, not a pass
  check drafts FILE [--json] Fail when a draft under "## Drafted tickets" of FILE lacks a part, names no existing phase, is blocked by what is not a draft in the file or has a criterion check ticket would refuse
  check ticket N [--json] Fail when an acceptance criterion of issue N is not a named test, a command with its result, a sourced number or a named UI state, or uses a subjective word, or when it shares a footprint with another open ticket and neither is ordered against the other; warn, when parallelism is more than 1, that a ticket with no path or module under Knock-on runs alone
  check sandbox [--json] Start the configured docker image as a real run does, with the image contract probes (git, gh, bun, the harness CLI, a non-root user, a work folder and cache folders the user can write, git's credential and commit author), and print one line per item; exit 0 only when every item passes, and 0 with nothing to check under the host sandbox
  check structure [--json] [--baseline | --update] Fail on a new folder over the size limit, prefix cluster, name that repeats its folder, file in a frozen folder, re-export shim, server file without its guard import, client file importing a server module, import across a declared boundary or import cycle; recorded ones in .forger/structure-baseline.json warn; --baseline writes the record once, --update drops entries that no longer hold
  check ci [--json] [--baseline | --update] Report runtime versions that disagree or float across version files, workflows, install scripts and Dockerfiles, a cache key that changes only with a lockfile and has no restore-keys, a job run again on the merge push and a suite two jobs of one event call; each warns until .forger/ci-baseline.json exists, then a new one fails; a provider it cannot read is a gap; --baseline writes the record once, --update drops entries that no longer hold
  check tracker [--json] On a Jira tracker, say per line whether the credential variables are set, the site accepts the credential, the project exists and each configured status is one the project has; one passing line for the other kinds; never prints a credential
  check arch [--json] Fail on an import that crosses a forbidden edge of .forger/architecture.json
  check docs [--json] Fail on non-ASCII punctuation, emails, home paths, denylist terms and, with the docs pack, README writing rules, commands, flags and config keys a page names that the code lacks, closed roadmap issues, and pack opinions, command files and skills the reference pages leave out; passive voice warns on stderr`,
  async run(ctx) {
    const {values, positionals, projectRoot, pluginRoot} = ctx;
    if (positionals[1] === 'ui' && values.states) {
      try {
        const findings = await runStatesCheck(loadUiConfig(projectRoot), ctx.adapters.shellAppServer(projectRoot), ctx.adapters.playwrightScreenshotter(projectRoot));
        ctx.out(values.json ? JSON.stringify(findings) : formatViolations(findings, 'ui states'));
        if (findings.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err(values.json ? JSON.stringify({ok: false, infrastructure: e instanceof UiInfrastructureError, error: (e as Error).message}) : (e as Error).message);
        ctx.setExitCode(e instanceof UiInfrastructureError ? 2 : 1);
      }
      return;
    }
    if (positionals[1] === 'tracker') {
      const lines = trackerLines(jiraSettingsOf(loadConfig(projectRoot)), ctx.deps.env ?? process.env, ctx.capture());
      ctx.out(values.json ? JSON.stringify({ok: lines.every(l => l.ok), lines}) : formatTrackerLines(lines));
      if (!lines.every(l => l.ok)) ctx.setExitCode(1);
      return;
    }
    if (positionals[1] === 'a11y') {
      try {
        const {findings, warnings} = await runA11y(loadUiConfig(projectRoot), ctx.adapters.shellAppServer(projectRoot), ctx.adapters.playwrightAuditor(projectRoot));
        // On stderr, so --json stays the list of findings.
        for (const w of applyWaivers(warnings, loadWaivers(projectRoot)).violations) ctx.err(`warning ${w.file}:${w.line}: ${w.opinion}: ${w.rule}: ${w.detail}`);
        ctx.out(values.json ? JSON.stringify(findings) : formatViolations(findings, 'a11y'));
        if (findings.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err(values.json ? JSON.stringify({ok: false, infrastructure: e instanceof UiInfrastructureError, error: (e as Error).message}) : (e as Error).message);
        ctx.setExitCode(e instanceof UiInfrastructureError ? 2 : 1);
      }
      return;
    }
    if (positionals[1] === undefined) {
      try {
        const report = await runChecks(projectRoot, pluginRoot, ctx.run(), specProvider(ctx), harnessOfRoot(projectRoot), ctx.tracker(), {server: ctx.adapters.shellAppServer(projectRoot), auditor: ctx.adapters.playwrightAuditor(projectRoot)}, ctx.commandHelp());
        ctx.out(values.json ? JSON.stringify(report) : values.summary ? formatSummary(report) : formatCheckReport(report));
        if (!report.ok) ctx.setExitCode(1);
        const warning = appendCheckRecords(report, checkWorker(ctx.deps.env ?? process.env), loopRootOf(ctx.run(), projectRoot), loadConfig(projectRoot).paths.checks);
        if (warning) ctx.err(warning);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(exitOf(e));
      }
      return;
    }
    if (positionals[1] === 'drafts') {
      const file = positionals[2];
      if (!file || !existsSync(resolve(projectRoot, file))) {
        ctx.err(file ? `check drafts: no such file: ${file}` : 'check drafts: give the file, as in "check drafts docs/review-code-structure.md"');
        ctx.setExitCode(1);
        return;
      }
      const doc = parseDrafts(readFileSync(resolve(projectRoot, file), 'utf-8'));
      let open: {number: number; title: string}[];
      try {
        open = doc.carried.length > 0 ? openTickets(ctx.tracker(), doc.carried) : [];
      } catch (e) {
        ctx.err(`check drafts: could not read the tickets named as open from the last review: ${(e as Error).message}`);
        ctx.setExitCode(1);
        return;
      }
      const problems = draftsProblems(doc, draftAcceptanceRule(criterionOptions(projectRoot, loadConfig(projectRoot))), open);
      const ok = problems.length === 0;
      ctx.out(values.json ? JSON.stringify({file, ok, drafts: doc.drafts.map(d => d.title), problems}) : ok ? `${file}: ${doc.drafts.length} draft(s), each can be filed` : `${file}: ${problems.length} problem(s)\n${problems.map(p => `- ${p}`).join('\n')}`);
      if (!ok) ctx.setExitCode(1);
      return;
    }
    if (positionals[1] === 'ticket') {
      const n = Number(positionals[2]);
      if (!Number.isInteger(n) || n <= 0) {
        ctx.err('check ticket: give the issue number, as in "check ticket 42"');
        ctx.setExitCode(1);
        return;
      }
      let body: string;
      try {
        body = ctx.tracker().text(n);
      } catch (e) {
        ctx.err(`check ticket: could not read issue #${n}: ${(e as Error).message}`);
        ctx.setExitCode(1);
        return;
      }
      const config = loadConfig(projectRoot);
      const result = checkTicketText(body, criterionOptions(projectRoot, config));
      let native: number[] = [];
      try {
        const open = ctx.tracker().openTickets(config.tracker.label);
        const subject = open.find(t => t.number === n) ?? {number: n, body, native: []};
        native = subject.native;
        result.problems.push(...checkSequencing({...subject, body}, open));
      } catch (e) {
        result.warnings.push(`could not compare with the other open tickets: ${(e as Error).message}`);
      }
      try {
        result.problems.push(...placementProblems(body, placementContext(projectRoot, ctx.tracker(), native)));
      } catch (e) {
        result.warnings.push(`could not check the Placement against the structure: ${(e as Error).message}`);
      }
      let effort: string | null = null;
      try {
        if (!hasNotSplit(body) && ctx.tracker().labels(n).includes('effort:large')) effort = 'large';
      } catch (e) {
        result.warnings.push(`could not read the labels for the effort: ${(e as Error).message}`);
      }
      try {
        result.problems.push(...sizeProblems(body, {effort, tree: repoTree(projectRoot, ctx.run())}));
      } catch (e) {
        result.warnings.push(`could not check the paths the criteria name: ${(e as Error).message}`);
      }
      const reach = reachFindings(body, ctx.capture());
      result.problems.push(...reach.problems);
      result.warnings.push(...reach.warnings);
      const alone = footprintWarning(body, config.parallelism);
      if (alone !== null) result.warnings.push(alone);
      result.ok = result.problems.length === 0;
      ctx.out(
        values.json
          ? JSON.stringify({issue: n, ok: result.ok, problems: result.problems, warnings: result.warnings, criteria: result.criteria})
          : (result.ok ? `#${n}: every acceptance criterion can be checked` : `#${n}: ${result.problems.length} problem(s)\n${result.problems.map(p => `- ${p}`).join('\n')}`) +
            result.warnings.map(w => `\nwarning: ${w}`).join('')
      );
      if (!result.ok) ctx.setExitCode(1);
      return;
    }
    if (positionals[1] === 'sandbox') {
      const config = loadConfig(projectRoot);
      if (config.sandbox !== 'docker') {
        ctx.out(values.json ? JSON.stringify({sandbox: config.sandbox, ok: true, items: []}) : `sandbox ${config.sandbox}: nothing to check`);
        return;
      }
      const run = ctx.capture();
      const origin = run('git remote get-url origin').stdout.trim();
      const found = resolveSandboxImage(run, projectRoot, config.sandbox_image, origin);
      if ('error' in found) {
        ctx.err(values.json ? JSON.stringify({sandbox: 'docker', ok: false, error: found.error}) : found.error);
        ctx.setExitCode(1);
        return;
      }
      const results = checkContract(run, found.image, contractItems(config.harness, repoKey(origin)), containerFlags({repoKey: repoKey(origin), limits: config.sandbox_limits}));
      const ok = results.every(r => r.ok);
      const warning = ownerTokenWarning(config.credentials.github, ctx.deps.env ?? process.env);
      ctx.out(values.json ? JSON.stringify({sandbox: 'docker', image: found.image, ok, items: results, warnings: warning ? [warning] : []}) : [...formatContract(found.image, results), ...(warning ? [`warning: ${warning}`] : [])].join('\n'));
      if (!ok) ctx.setExitCode(1);
      return;
    }
    if (positionals[1] === 'spec') {
      const {findings, gaps, summary} = runSpecDecision(ctx.run(), specProvider(ctx), ctx.tracker());
      ctx.out(values.json ? JSON.stringify({findings, gaps, summary}) : formatViolations(findings, 'spec') + gaps.map(g => `\ngap (${g.modality}): ${g.opinion}: ${g.detail}`).join(''));
      if (findings.length > 0 || gaps.some(g => g.modality === 'MUST')) ctx.setExitCode(1);
      return;
    }
    if (positionals[1] === 'structure') {
      try {
        const run = ctx.run();
        if (values.baseline || values.update) {
          const n = values.baseline ? writeStructureBaseline(projectRoot, run) : updateStructureBaseline(projectRoot, run);
          const out = values.baseline ? {baseline: 'written', entries: n} : {baseline: 'updated', removed: n};
          ctx.out(values.json ? JSON.stringify(out) : values.baseline ? `structure baseline: ${n} entries recorded` : `structure baseline: ${n} entries removed`);
          return;
        }
        const {findings, warnings} = runStructureCheck(projectRoot, run, ctx.tracker(), {inRun: (ctx.deps.env ?? process.env)[WORKER_ROLE_VAR] === 'worker'});
        const open = applyWaivers(findings, loadWaivers(projectRoot)).violations;
        const shape = (f: {file: string; line: number; rule: string; detail: string}) => ({rule: f.rule, path: f.file, line: f.line, message: f.detail});
        if (values.json) ctx.out(JSON.stringify({findings: open.map(shape), warnings: warnings.map(w => ({...shape(w), lines: w.lines, marked: w.marked}))}));
        else {
          ctx.out(formatViolations(open, 'structure'));
          for (const w of warnings) ctx.err(`${w.marked ? 'marked' : 'warning'}: ${w.file}:${w.line}: ${w.rule}: ${w.detail}`);
        }
        if (open.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (positionals[1] === 'ci') {
      try {
        const run = ctx.run();
        if (values.baseline || values.update) {
          const n = values.baseline ? writeCiBaseline(projectRoot, run) : updateCiBaseline(projectRoot, run);
          const out = values.baseline ? {baseline: 'written', entries: n} : {baseline: 'updated', removed: n};
          ctx.out(values.json ? JSON.stringify(out) : values.baseline ? `ci baseline: ${n} entries recorded` : `ci baseline: ${n} entries removed`);
          return;
        }
        const {findings, warnings, gaps} = runCiCheck(projectRoot, run, ctx.tracker());
        const waivers = loadWaivers(projectRoot);
        const {violations} = applyWaivers(findings, waivers);
        const soft = applyWaivers(warnings, waivers).violations;
        const open = classifyGaps(gaps, waivers).filter(g => !g.waiver);
        if (values.json) ctx.out(JSON.stringify({findings: violations, warnings: soft, gaps: open}));
        else {
          ctx.out([formatViolations(violations, 'ci'), ...open.map(g => `gap (${g.severity}) ${g.file}: ${g.opinion}: ${g.detail}`)].join('\n'));
          for (const w of soft) ctx.err(`warning: ${w.file}:${w.line}: ${w.opinion}: ${w.detail}`);
        }
        if (violations.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (!(positionals[1] in SINGLE) && !['commands', 'models', 'delivery', 'safety', 'journeys', 'budgets'].includes(positionals[1])) {
      ctx.err('Usage: check [--json | --summary] | check drafts|docs|arch|structure|ci|decisions|guards|hooks|commands|models|safety|delivery|journeys|budgets|tests|coverage|ui|spec|a11y|sandbox [--json] | check coverage --update');
      ctx.setExitCode(1);
      return;
    }
    if (positionals[1] === 'coverage' && (values.uncovered !== undefined || values.files)) {
      try {
        const out = coverageGaps(projectRoot, values.uncovered ?? null);
        if (out !== '') ctx.out(out);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (positionals[1] === 'coverage' && values.update) {
      try {
        const next = updateCoverageBaseline(projectRoot);
        const pct = (bp: number | null) => (bp === null ? null : bp / 100);
        const out = {updated: next !== null, line_coverage: pct(next?.lines ?? null), function_coverage: pct(next?.functions ?? null)};
        ctx.out(values.json ? JSON.stringify(out) : next === null ? 'coverage baseline: unchanged' : `coverage baseline: raised to ${(next.lines / 100).toFixed(2)}% of lines${next.functions === null ? '' : `, ${(next.functions / 100).toFixed(2)}% of functions`}`);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (positionals[1] === 'journeys') {
      try {
        const run = ctx.run();
        const waivers = loadWaivers(projectRoot);
        if (values.update) {
          const update = updateJourneyTimes(projectRoot, run, values.slower === true);
          const violations = applyWaivers(update.findings, waivers).violations;
          const lines = [...update.moved.map(n => `journey "${n}": recorded ${update.times[n]}s${update.loosened.includes(n) ? ' (loosened with --slower: the record is now slower)' : ''}`), ...update.refused, ...(violations.length > 0 ? [formatViolations(violations, 'journeys')] : []), ...(update.moved.length + update.refused.length + violations.length === 0 ? ['journeys baseline: unchanged'] : [])];
          ctx.out(values.json ? JSON.stringify({moved: update.moved, refused: update.refused, loosened: update.loosened, times: update.times, findings: violations}) : lines.join('\n'));
          if (update.refused.length > 0 || violations.length > 0) ctx.setExitCode(1);
          return;
        }
        const {findings, gaps, timings} = runJourneysCheck(projectRoot, run);
        const {violations} = applyWaivers(findings, waivers);
        const open = classifyGaps(gaps, waivers).filter(g => !g.waiver);
        const lines = open.map(g => `gap (${g.severity}) ${g.file}: ${g.opinion}: ${g.detail}`);
        if (values.json) ctx.out(JSON.stringify({findings: violations, gaps: open, journeys: timings}));
        else ctx.out([formatViolations(violations, 'journeys'), ...timings.map(t => `journey "${t.name}": ${t.seconds === null ? 'failed' : `${t.seconds}s`}${t.slow ? `, measured again after ${t.slow.map(s => `${s}s`).join(', ')}` : ''}`), ...lines].join('\n'));
        if (violations.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (positionals[1] === 'budgets' && values.update) {
      try {
        const update = updateBudgetsBaseline(projectRoot, ctx.run());
        ctx.out(values.json ? JSON.stringify(update) : [...update.moved.map(n => `budget "${n}": recorded ${update.baseline[n]}`), ...update.removed.map(n => `budget "${n}": removed, its member is no longer listed`), ...update.refused, ...(update.moved.length + update.removed.length + update.refused.length === 0 ? ['budgets baseline: unchanged'] : [])].join('\n'));
        if (update.refused.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (positionals[1] === 'budgets') {
      try {
        const {findings, gaps, budgets} = runBudgetsReport(projectRoot, ctx.run());
        const waivers = loadWaivers(projectRoot);
        const {violations} = applyWaivers(findings, waivers);
        const open = classifyGaps(gaps, waivers).filter(g => !g.waiver);
        const lines = open.map(g => `gap (${g.severity}) ${g.file}: ${g.opinion}: ${g.detail}`);
        ctx.out(values.json ? JSON.stringify({findings: violations, gaps: open, budgets}) : [formatViolations(violations, 'budgets'), ...lines].join('\n'));
        if (violations.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (positionals[1] === 'delivery') {
      try {
        const {findings, gaps} = runDeliveryCheckOutput(projectRoot);
        const waivers = loadWaivers(projectRoot);
        const {violations} = applyWaivers(findings, waivers);
        const open = classifyGaps(gaps, waivers).filter(g => !g.waiver);
        const lines = open.map(g => `gap (${g.severity}) ${g.file}: ${g.opinion}: ${g.detail}`);
        // --json stays the findings array every single check prints; the gap goes beside it.
        if (values.json) {
          ctx.out(JSON.stringify(violations));
          for (const l of lines) ctx.err(l);
        } else ctx.out(lines.length > 0 ? lines.join('\n') : formatViolations(violations, 'delivery'));
        if (violations.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (positionals[1] === 'safety') {
      try {
        const {findings, warnings} = runSafetyCheckOutput(projectRoot, ctx.run(), ctx.tracker());
        const waivers = loadWaivers(projectRoot);
        const {violations} = applyWaivers(findings, waivers);
        ctx.out(values.json ? JSON.stringify(violations) : formatViolations(violations, 'safety'));
        for (const w of applyWaivers(warnings, waivers).violations) ctx.err(`warning: ${w.file}:${w.line}: ${w.opinion}: ${w.rule}: ${w.detail}`);
        if (violations.length > 0) ctx.setExitCode(1);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    let violations;
    try {
      const run = ctx.run();
      const found = positionals[1] === 'models' ? runModelsCheck(loadConfig(projectRoot), harnessOfRoot(projectRoot)) : positionals[1] === 'commands' ? runCommandsCheck(projectRoot, commandPathsOf(pluginRoot, harnessOfRoot(projectRoot)), run) : SINGLE[positionals[1] as keyof typeof SINGLE](projectRoot, run, () => ctx.tracker(), ctx.commandHelp());
      violations = applyWaivers(found, loadWaivers(projectRoot)).violations;
    } catch (e) {
      ctx.err((e as Error).message);
      ctx.setExitCode(exitOf(e));
      return;
    }
    ctx.out(values.json ? JSON.stringify(violations) : formatViolations(violations, positionals[1]));
    if (positionals[1] === 'coverage') {
      for (const e of coverageExclusions(projectRoot)) ctx.err(`excluded from the coverage floor: ${e.path}: ${e.reason}`);
    }
    if (positionals[1] === 'docs') {
      for (const w of runDocsWarnings(projectRoot, ctx.run())) ctx.err(`warning: ${w.file}:${w.line}: ${w.rule}: ${w.detail}`);
    }
    if (violations.length > 0) ctx.setExitCode(1);
  },
};
