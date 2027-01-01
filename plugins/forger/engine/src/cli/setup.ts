import {formatJiraSetupNote, jiraSetupNote, openTracker, type JiraSetupNote} from '../tracker';
import {StatusIssueHalt, ensureLabels, pathCleaner, requireVerifyStatus, VERIFY_STATUS_CONTEXT, type RequireOutcome} from '../loop';
import {forgerPath, loadConfig, publishesVerifyStatus} from '../config';
import {flavourRef, loadFlavour} from '../pipeline';
import {findHarness, playwrightAuditor, shellAppServer} from '../adapters';
import type {Harness} from '../ports';
import {commandFileFacts, deliveryNotConfigured, formatUntrackedCommands, modelsProblems, runChecks} from '../checks';
import {harnessOfRoot} from './harness-of';
import {specProvider} from './spec-provider';
import {markResolved, ownSessionNote, commandFilePaths, coverageAdvice, formatCoverageAdvice, formatSetup, failingChecksOf, formatUpgrade, formatUpgradeChecks, upgradeChangedFiles, type UpgradeChecks, readRepoFacts, type CoverageAdvice, loadPresets, offerPresets, parsePackList, runSetup, runUpgrade, trackedRuntimeFiles, formatTrackedRuntime, botAdvice, formatBotAdvice, chooseStarter, hasSourceFile, loadStarters, withStarterPacks, type StarterManifest} from '../packs';
import {existsSync, readFileSync} from 'fs';
import {join} from 'path';
import {launcherOnPath, recordProject} from './launcher';
import {homedir} from 'os';
import {RunnerLock} from '../loop';
import {readSupervisor} from './supervise/lease';
import {formatCredentialSetup, formatSandboxSetup, setupCredential, setupSandbox, type CredentialSetup, type SandboxSetup} from './setup-sandbox';
import {formatUnread, unreadChecks, type UnreadCheck} from './language-reach';
import type {Command, CommandContext} from './command';

/** setup runs before any `.forger/` exists, so outside a repository it acts where it was run. */
function setupRoot(ctx: CommandContext): string {
  try {
    return ctx.projectRoot;
  } catch {
    return process.cwd();
  }
}

/** Notes this repository in the machine's list of set-up repositories, which `install` reads; a failure to write it never fails setup. */
function remember(ctx: CommandContext): void {
  if (!ctx.deps.env && process.env.NODE_ENV === 'test') return;
  try {
    recordProject((ctx.deps.env ?? process.env).HOME || homedir(), setupRoot(ctx));
  } catch {
    // the list is a convenience for install
  }
}

/** What holds the repository right now: a live runner's pid, then a live supervisor's. Nothing readable holds nothing. */
function liveHolders(ctx: CommandContext): string[] {
  const held: string[] = [];
  try {
    const pid = new RunnerLock(join(setupRoot(ctx), loadConfig(setupRoot(ctx)).paths.lock)).liveHolder();
    if (pid !== null) held.push(`a runner (pid ${pid})`);
  } catch {
    // no readable config or lock: no runner
  }
  try {
    const sup = readSupervisor(ctx);
    if (sup !== null) held.push(`a supervisor (pid ${sup.pid ?? 'unknown'})`);
  } catch {
    // outside a repository there is no lease
  }
  return held;
}

interface LabelOutcome {
  created: string[];
  error?: string;
}

/** GitHub repositories only; a failure (no gh, no remote) is reported, not fatal, since the files are already installed. */
function createLabels(ctx: CommandContext): LabelOutcome {
  const config = loadConfig(setupRoot(ctx));
  if (config.tracker.kind === 'jira') return {created: []};
  const tracker = openTracker(config, ctx.run(), ctx.capture(), pathCleaner(setupRoot(ctx)));
  if (tracker.queue !== 'tracker') return {created: []};
  try {
    return {created: ensureLabels(tracker, config.tracker.label)};
  } catch (e) {
    return {created: [], error: `could not create the loop labels: ${(e as Error).message}`};
  }
}

/** GitHub repositories only, and never fatal: a token without admin rights is common, so the gap is reported for the owner to close. */
function requireVerify(ctx: CommandContext): RequireOutcome | undefined {
  const config = loadConfig(setupRoot(ctx));
  if (!publishesVerifyStatus(config)) return undefined;
  const {github} = config.credentials;
  if (github.source !== 'app') return requireVerifyStatus(ctx.capture(), config.base_branch);
  const appId = Number((ctx.deps.env ?? process.env)[github.app_id_variable]);
  if (!Number.isInteger(appId) || appId <= 0) return {required: false, added: false, error: `${github.app_id_variable} holds no GitHub App id to bind the check to`};
  return requireVerifyStatus(ctx.capture(), config.base_branch, appId);
}

interface JiraOutcome extends JiraSetupNote {
  status_issue?: boolean;
  error?: string;
}

/** Jira repositories only: the status issue needs the credential; a failure is reported, never fatal. */
function jiraSetup(ctx: CommandContext): JiraOutcome | undefined {
  const config = loadConfig(setupRoot(ctx));
  if (config.tracker.kind !== 'jira') return undefined;
  const note = jiraSetupNote(ctx.deps.env ?? process.env);
  if (!note.checks_run) return note;
  try {
    new StatusIssueHalt(openTracker(config, ctx.run(), ctx.capture(), pathCleaner(setupRoot(ctx)))).writeStatus('Loop status, generated by forger.');
    return {...note, status_issue: true};
  } catch (e) {
    return {...note, status_issue: false, error: `could not make the status issue: ${(e as Error).message}`};
  }
}

function formatRequire(r: RequireOutcome | undefined, branch: string, protect: boolean, applicable: boolean): string[] {
  if (!applicable) return [];
  if (!protect) return [`protection left alone: run setup --protect to make ${branch} require ${VERIFY_STATUS_CONTEXT}`];
  if (!r) return [];
  if (r.error) return [`! could not make ${branch} require ${VERIFY_STATUS_CONTEXT}: ${r.error}; add it to the branch protection by hand`];
  return [r.added ? `changed  ${branch} now requires ${VERIFY_STATUS_CONTEXT}` : `kept    ${branch} already requires ${VERIFY_STATUS_CONTEXT}`];
}

function answer(ctx: CommandContext, command: string): string {
  try {
    return ctx.run()(command).trim();
  } catch {
    return '';
  }
}

/**
 * The branch setup would write on the base branch of, when it is the checked-out one. A repository with no
 * commit yet has no base branch checkout to dirty, and a base branch not yet recorded is only the remote's default.
 */
function baseBranchCheckedOut(ctx: CommandContext, flag: string | undefined): string | null {
  const root = setupRoot(ctx);
  if (answer(ctx, 'git rev-parse --verify -q HEAD') === '') return null;
  const current = answer(ctx, 'git symbolic-ref --short HEAD');
  if (current === '') return null;
  let base = flag;
  if (!base) {
    if (existsSync(forgerPath(root, '.forger/workloop.config.json'))) base = loadConfig(root).base_branch;
    else {
      const remote = answer(ctx, 'git symbolic-ref --short refs/remotes/origin/HEAD');
      base = remote.startsWith('origin/') ? remote.slice('origin/'.length) : undefined;
    }
  }
  return base !== undefined && base === current ? current : null;
}

const DEFAULT_REPORT = 'coverage/lcov.info';

/** Only when the testing pack is chosen; unreadable repository facts skip the advice rather than fail setup. */
function coverageNextStep(ctx: CommandContext, chosen: string[]): CoverageAdvice | undefined {
  if (!chosen.includes('testing')) return undefined;
  const root = setupRoot(ctx);
  try {
    const settingsPath = forgerPath(root, '.forger/testing.json');
    const settings = existsSync(settingsPath) ? (JSON.parse(readFileSync(settingsPath, 'utf-8')) as {coverage_report?: unknown}) : {};
    const named: unknown = Array.isArray(settings.coverage_report) ? settings.coverage_report[0] : settings.coverage_report;
    const report = typeof named === 'string' ? named : DEFAULT_REPORT;
    return coverageAdvice({gates: loadConfig(root).gates, report, reportExists: existsSync(join(root, report)), facts: readRepoFacts(root)});
  } catch {
    return undefined;
  }
}

export const setup: Command = {
  name: 'setup',
  needs: 'none',
  flags: ['force', 'json', 'protect', 'gates', 'base-branch', 'tracker', 'flavour', 'preset', 'packs', 'upgrade', 'resolved', 'harness', 'sandbox', 'credential', 'no-starter', 'starter', 'jira-site', 'jira-project'],
  help: `  setup [--json] [--gates CMD] [--base-branch B] [--tracker KIND] [--jira-site URL --jira-project KEY] [--flavour NAME] [--packs A,B] [--harness H] [--sandbox S] [--credential KIND] [--starter NAME | --no-starter] [--upgrade] [--resolved PATH ...] [--protect] [--force]
                   Install the chosen opinion packs (default base and structure) into .forger/, never overwriting,
                   and record them in .forger/forger.lock.json. On a GitHub tracker it creates the loop
                   labels. On the base branch it refuses and writes nothing: run it on another branch.
                   It leaves branch protection alone and prints the command; --protect makes the base branch
                   require the forger/verify check, when the token can, and reports it as a change.
                   It installs forger's tool-call hook into the harness's project settings, keeping
                   a settings file that already runs it.
                   With the safety pack, it prints for a Renovate or Dependabot configuration it finds the cooldown and grouping settings; it edits neither.
                   It also lists each runtime file git tracks, with the git rm --cached command that stops tracking it; it runs none.
                   When it writes the config it records the base branch: --base-branch wins, then the remote's default branch,
                   then the current branch, then the template's; it prints which one it used. A config that exists is kept.
                   --tracker jira with --jira-site and --jira-project writes tracker.kind and tracker.jira, creates no label and makes the
                   status issue when JIRA_EMAIL and JIRA_API_TOKEN are set; without them it says which are missing and that the checks have not run
                   --flavour NAME records the flavour (shipped or in .forger/flavours/) the config picks skills with;
                   --preset NAME is the same
                   --harness H sets the harness (claude, opencode, codex, copilot) and installs its commands
                   --sandbox S sets where workers run (host or docker); docker also checks that the Docker API is reachable
                   --credential KIND sets whether the harness's model credential is an api_key or a subscription token,
                   and says how to make a subscription token for headless use
                   --starter NAME copies the named starter skeleton (default for a repository with no source file: Bun and TypeScript),
                   sets the gates to its own and installs the packs it is configured for; --no-starter copies none; never overwrites
                   --upgrade installs the default packs the project lacks, then brings installed packs to this plugin's version: untouched files take the
                   new version, refined files are kept, files both sides changed get <file>.upstream;
                   --resolved PATH (repeatable) marks a conflict resolved: for a file with a <file>.upstream beside it, the lock takes the pack's hash
                   and the .upstream file is deleted, so the next upgrade keeps the merged file; it refuses a path with no .upstream file
                   when it wrote a file or added a pack it then runs the checks and names each one that fails (failing_checks with --json)
                   It refuses, exit 1 and nothing written, while a live runner or supervisor holds the repository; run halt --wait first.
                   --force writes anyway and names what it overrode`,
  async run(ctx) {
    const {values, pluginRoot, installedSkills} = ctx;
    const holders = liveHolders(ctx);
    if (holders.length > 0) {
      if (!values.force) {
        ctx.err(`setup writes into the checkout, and ${holders.join(' and ')} holds it. Run halt --wait first, then setup again (--force overrides).`);
        ctx.setExitCode(1);
        return;
      }
      ctx.err(`--force: writing although ${holders.join(' and ')} holds the checkout`);
    }
    const resolved = values.resolved as string[] | undefined;
    if (!values.upgrade && !(resolved && resolved.length > 0)) {
      const onBase = baseBranchCheckedOut(ctx, values['base-branch'] as string | undefined);
      if (onBase !== null) {
        ctx.err(`setup writes into the checkout, and ${onBase} is the base branch. Switch to another branch (git switch -c forger-setup), then run setup again.`);
        ctx.setExitCode(1);
        return;
      }
    }
    if (resolved && resolved.length > 0) {
      try {
        const done = markResolved(setupRoot(ctx), pluginRoot, resolved);
        ctx.out(values.json ? JSON.stringify({resolved: done}) : done.map(p => `resolved       ${p}`).join('\n'));
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    if (values.upgrade) {
      try {
        const upgrade = runUpgrade(setupRoot(ctx), pluginRoot, c => ctx.run()(c), harnessOfRoot(setupRoot(ctx)));
        remember(ctx);
        const unread = unreadChecks(setupRoot(ctx), pluginRoot, c => ctx.run()(c));
        const tracked = trackedRuntimeFiles(setupRoot(ctx), c => ctx.run()(c));
        let checks: UpgradeChecks | undefined;
        if (upgradeChangedFiles(upgrade)) {
          try {
            checks = {failing: failingChecksOf(await runChecks(setupRoot(ctx), pluginRoot, ctx.run(), specProvider(ctx), harnessOfRoot(setupRoot(ctx)), openTracker(loadConfig(setupRoot(ctx)), ctx.run(), ctx.capture(), pathCleaner(setupRoot(ctx))), {server: shellAppServer(setupRoot(ctx)), auditor: playwrightAuditor(setupRoot(ctx))}))};
          } catch (e) {
            checks = {error: (e as Error).message};
          }
        }
        const checked = checks && 'failing' in checks ? {failing_checks: checks.failing} : checks ? {checks_error: checks.error} : {};
        ctx.out(values.json ? JSON.stringify({...upgrade, ...(unread.length > 0 ? {unread} : {}), ...(tracked.length > 0 ? {tracked_runtime: tracked} : {}), ...checked}) : [formatUpgrade(upgrade), ...formatUnread(unread), ...formatTrackedRuntime(tracked), ...(checks ? formatUpgradeChecks(checks) : [])].join('\n'));
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
      }
      return;
    }
    let flavour: string | undefined;
    const wanted = (values.flavour ?? values.preset) as string | undefined;
    if (wanted) {
      try {
        flavour = flavourRef(loadFlavour(pluginRoot, forgerPath(setupRoot(ctx), '.forger'), wanted));
      } catch (e) {
        ctx.err(`Unknown flavour: ${(e as Error).message}`);
        ctx.setExitCode(1);
        return;
      }
    }
    let result;
    let starter: StarterManifest | undefined;
    let harness: Harness | undefined;
    try {
      harness = values.harness ? findHarness(values.harness) : undefined;
      const choice = chooseStarter({
        hasSource: hasSourceFile(setupRoot(ctx)),
        noStarter: values['no-starter'] === true,
        wanted: values.starter as string | undefined,
        available: loadStarters(pluginRoot),
      });
      starter = choice.kind === 'use' ? choice.starter : undefined;
      result = runSetup(setupRoot(ctx), pluginRoot, {
        packs: parsePackList(values.packs),
        gates: values.gates,
        run: c => ctx.run()(c),
        baseBranch: values['base-branch'],
        trackerKind: values.tracker,
        jiraSite: values['jira-site'] as string | undefined,
        jiraProject: values['jira-project'] as string | undefined,
        flavour,
        starter,
        harness,
        hookHarness: harness ?? findHarness(loadConfig(setupRoot(ctx)).harness),
      });
    } catch (e) {
      ctx.err((e as Error).message);
      ctx.setExitCode(1);
      return;
    }
    remember(ctx);
    let box: SandboxSetup | undefined;
    if (values.sandbox) {
      try {
        box = setupSandbox(setupRoot(ctx), values.sandbox, ctx.capture());
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
        return;
      }
      if (box.docker && (!box.docker.reachable || !box.docker.image)) ctx.setExitCode(1);
    }
    const unread: UnreadCheck[] = unreadChecks(setupRoot(ctx), pluginRoot, c => ctx.run()(c));
    let credential: CredentialSetup | undefined;
    if (values.credential) {
      try {
        credential = setupCredential(setupRoot(ctx), findHarness(values.harness ?? loadConfig(setupRoot(ctx)).harness), values.credential);
      } catch (e) {
        ctx.err((e as Error).message);
        ctx.setExitCode(1);
        return;
      }
    }
    const tracked = trackedRuntimeFiles(setupRoot(ctx), c => ctx.run()(c));
    const written = new Set(result.files.filter(f => f.action === 'written').map(f => f.path));
    const commandNotes = commandFileFacts(setupRoot(ctx), harness ? commandFilePaths(pluginRoot, harness) : [], ctx.run()).filter(f => written.has(f.path) && f.state !== 'tracked');
    const modelNotes = modelsProblems(loadConfig(setupRoot(ctx)), harness ?? findHarness(loadConfig(setupRoot(ctx)).harness), null).map(f => f.detail);
    const labels = createLabels(ctx);
    const jira = jiraSetup(ctx);
    const protect = values.protect === true;
    const verifyCheck = protect ? requireVerify(ctx) : undefined;
    const protectable = publishesVerifyStatus(loadConfig(setupRoot(ctx)));
    const chosen = starter ? withStarterPacks(parsePackList(values.packs), starter) : parsePackList(values.packs);
    const coverage = coverageNextStep(ctx, chosen);
    const delivery = chosen.includes('delivery') ? deliveryNotConfigured(setupRoot(ctx)) : null;
    const bots = chosen.includes('safety') ? botAdvice(setupRoot(ctx), loadConfig(setupRoot(ctx)).deps.cooldown_days) : [];
    const offered = offerPresets(loadPresets(pluginRoot), installedSkills());
    const presets = offered.map(p => p.name);
    if (values.json) ctx.out(JSON.stringify({...result, ...(unread.length > 0 ? {unread} : {}), ...(tracked.length > 0 ? {tracked_runtime: tracked} : {}), ...(commandNotes.length > 0 ? {untracked_commands: commandNotes} : {}), ...(modelNotes.length > 0 ? {models_problems: modelNotes} : {}), presets, labels, ...(jira ? {jira} : {}), ...(box ? {sandbox: box} : {}), ...(credential ? {credential} : {}), ...(verifyCheck ? {verify_check: verifyCheck} : {}), ...(coverage ? {coverage, next_steps: coverage.next_steps} : {}), ...(delivery ? {delivery_not_configured: delivery} : {}), ...(bots.length > 0 ? {dependency_bots: bots} : {})}));
    else
      ctx.out(
        [
          formatSetup(result, presets),
          ...formatUnread(unread),
          ...formatTrackedRuntime(tracked),
          ...formatUntrackedCommands(commandNotes),
          ...modelNotes.map(n => `! ${n}`),
          ...ownSessionNote(harness, pluginRoot),
          ...(box ? formatSandboxSetup(box) : []),
          ...(credential ? formatCredentialSetup(credential) : []),
          ...labels.created.map(l => `label   ${l}`),
          ...(labels.error ? [`! ${labels.error}`] : []),
          ...(jira ? [...formatJiraSetupNote(jira), ...(jira.status_issue ? ['status  issue made'] : []), ...(jira.error ? [`! ${jira.error}`] : [])] : []),
          ...formatRequire(verifyCheck, loadConfig(setupRoot(ctx)).base_branch, protect, protectable),
          ...(coverage ? [formatCoverageAdvice(coverage)] : []),
          ...(delivery ? [`! ${delivery}`] : []),
          ...formatBotAdvice(bots),
          ...(launcherOnPath((ctx.deps.env ?? process.env).PATH) ? [] : ['Run forger link to put the forger command on your path (it edits no shell profile).']),
        ].join('\n')
      );
  },
};
