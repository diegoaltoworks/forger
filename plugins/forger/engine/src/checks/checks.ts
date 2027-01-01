/**
 * `check`: one command that runs every check the installed packs declare, in
 * the lock's order, and folds in the project's waivers. Which checks run and
 * how results combine are pure; only `runChecks` reads the project.
 */

import {existsSync, readFileSync} from 'fs';

import {runArchCheckOutput} from './arch';
import {runBudgetsCheck} from './budgets';
import {runDecisionsCheck} from './decisions';
import {runDocsCheck, type CommandHelp} from './docs';
import {runGuardsCheck} from './guards';
import {runCommandsCheck} from './commands';
import {runHooksCheck} from './hooks';
import {runModelsCheck} from './models';
import {runDeliveryCheckOutput} from './delivery';
import {runJourneysCheck} from './journeys';
import type {CommandRunner, Harness, SpecProvider, Tracker} from '../ports';
import {runSafetyCheckOutput} from './safety';
import {runSpecDecision} from './spec';
import {runStructureCheck} from './structure';
import {runCoverageCheck, runTestsCheck} from './testing';
import {runCiCheck} from './workflows';
import {runA11yCheckOutput, runUiCheckOutput, type A11yPorts} from './ui';
import {commandFilePaths, listOpinions, LOCK_PATH, loadPacks, parseLock, type Lock, type LoadedPack, type Opinion} from '../packs';
import {applyWaivers, parseWaivers, staleWaivers, WAIVERS_PATH, type Finding, type WaivedFinding, type Waiver} from './waivers';
import {forgerPath, jiraSettingsOf, loadConfig} from '../config';
import {trackerFacts, type TicketFacts} from '../catalogue';
import {trackerLines} from '../tracker';
import {capturing} from '../ports';
import {classifyGaps, gapsFail, gapsOpen, MissingInputError, type Gap, type ReportedGap} from './gaps';

/** `unmeasured`: nothing failed, but something could not be measured, so it is not a pass. */
export type CheckStatus = 'passed' | 'failed' | 'waived' | 'unmeasured';

interface CheckResult {
  check: string;
  /** The installed opinions this check enforces, so a reader sees what is asserted, not just a status. */
  opinions: string[];
  status: CheckStatus;
  violations: Finding[];
  waived: WaivedFinding[];
  /** Unwaived findings that do not fail the check; absent when there are none. */
  warnings?: Finding[];
  /** What the check could not measure, apart from its violations. */
  gaps: ReportedGap[];
}

export interface CheckReport {
  ok: boolean;
  results: CheckResult[];
  /** Every gap of every check, so a reader sees what was not measured without walking the results. */
  gaps: ReportedGap[];
  /** Every waiver in force, matched or not. */
  waivers: Waiver[];
  staleWaivers: Waiver[];
  /** Checks that stopped on a missing input, beside others that failed; absent when every check ran. */
  notRun?: {check: string; reason: string}[];
}

export interface CheckContext {
  projectRoot: string;
  run: CommandRunner;
  /** Where requirement reports come from; absent means none installed. */
  spec?: SpecProvider | undefined;
  /** The configured tracker, where a branch's ticket is read; absent means no ticket can be read. */
  tracker?: Tracker | undefined;
  /** The harness whose hook settings `check hooks` reads; absent means none to check. */
  harness?: Harness | undefined;
  /** Where the engine's commands are; `check commands` compares the harness's command files with them. */
  pluginRoot?: string | undefined;
  /** What serves and audits the app for `a11y`; absent means the audit cannot run. */
  browser?: A11yPorts | undefined;
  /** The help text per engine command, which `check docs` compares the commands and flags a page names with; absent means they are not compared. */
  help?: CommandHelp | undefined;
}

/** A check's output: findings, and what it could not measure. */
export interface CheckOutput {
  findings: Finding[];
  warnings?: Finding[];
  gaps: Gap[];
  /** Opinions that were not measured at all, so a waiver of one cannot be judged stale. */
  unmeasured?: string[];
}

/** The project's `.forger/waivers.json`; none when the file is absent. */
export function loadWaivers(projectRoot: string): Waiver[] {
  const file = forgerPath(projectRoot, WAIVERS_PATH);
  return existsSync(file) ? parseWaivers(readFileSync(file, 'utf-8')) : [];
}

/** The catalogue's ticket facts as `tracker` gives them; none without a tracker. */
export function ticketLookup(tracker: Tracker | undefined): ((tickets: number[]) => TicketFacts | null) | undefined {
  return tracker && (tickets => trackerFacts(tracker, tickets));
}

/** Every check forger can run; a pack's manifest names these by id. */
export const CHECKS: Record<string, (ctx: CheckContext) => Finding[] | CheckOutput | Promise<CheckOutput>> = {
  ci: ctx => runCiCheck(ctx.projectRoot, ctx.run, ctx.tracker),
  docs: ctx => runDocsCheck(ctx.projectRoot, ctx.run, undefined, ticketLookup(ctx.tracker), ctx.help),
  arch: ctx => runArchCheckOutput(ctx.projectRoot, ctx.run),
  decisions: ctx => runDecisionsCheck(ctx.projectRoot, ctx.run),
  guards: ctx => runGuardsCheck(ctx.projectRoot, ctx.run, ctx.tracker),
  safety: ctx => runSafetyCheckOutput(ctx.projectRoot, ctx.run, ctx.tracker),
  delivery: ctx => runDeliveryCheckOutput(ctx.projectRoot),
  journeys: ctx => runJourneysCheck(ctx.projectRoot, ctx.run),
  budgets: ctx => runBudgetsCheck(ctx.projectRoot, ctx.run),
  tests: ctx => runTestsCheck(ctx.projectRoot, ctx.run),
  coverage: ctx => runCoverageCheck(ctx.projectRoot, ctx.run),
  structure: ctx => {
    const {findings, gaps} = runStructureCheck(ctx.projectRoot, ctx.run, ctx.tracker);
    return {findings, gaps};
  },
  ui: ctx => runUiCheckOutput(ctx.projectRoot, ctx.run),
  a11y: ctx => runA11yCheckOutput(ctx.projectRoot, ctx.browser),
  hooks: ctx => runHooksCheck(ctx.projectRoot, ctx.harness, ctx.pluginRoot ? {...process.env, FORGER_PLUGIN_ROOT: ctx.pluginRoot} : process.env),
  commands: ctx => (ctx.pluginRoot && ctx.harness ? runCommandsCheck(ctx.projectRoot, commandFilePaths(ctx.pluginRoot, ctx.harness), ctx.run) : []),
  models: ctx => runModelsCheck(loadConfig(ctx.projectRoot), ctx.harness),
  tracker: ctx => {
    return trackerLines(jiraSettingsOf(loadConfig(ctx.projectRoot)), process.env, capturing(ctx.run))
      .filter(l => !l.ok)
      .map(l => ({file: '.forger/workloop.config.json', line: 1, rule: 'tracker-ready', opinion: 'base.tracker-ready', detail: l.text}));
  },
  spec: ctx => {
    const {findings, gaps} = runSpecDecision(ctx.run, ctx.spec, ctx.tracker);
    return {findings, gaps};
  },
};

/** The check ids of the installed packs, in lock order, each once. An installed pack that cannot be found is an error. */
export function checksToRun(available: LoadedPack[], lock: Lock, known: string[] = Object.keys(CHECKS)): string[] {
  const ids: string[] = [];
  for (const locked of lock.packs) {
    const pack = available.find(a => a.manifest.id === locked.id);
    if (!pack) throw new Error(`Pack ${locked.id} is in ${LOCK_PATH} but not available in this plugin`);
    for (const c of pack.manifest.checks) {
      if (!known.includes(c)) throw new Error(`Pack ${locked.id} declares check ${c}, which forger cannot run`);
      if (!ids.includes(c)) ids.push(c);
    }
  }
  return ids;
}

export function buildReport(
  findings: Array<{check: string; findings: Finding[]; warnings?: Finding[]; gaps?: Gap[]; unmeasured?: string[]}>,
  waivers: Waiver[],
  opinions: Array<Pick<Opinion, 'id' | 'check'>> = []
): CheckReport {
  const results = findings.map(({check, findings: fs, warnings: soft = [], gaps: raw = []}): CheckResult => {
    const {violations, waived} = applyWaivers(fs, waivers);
    const warned = applyWaivers(soft, waivers);
    const gaps = classifyGaps(raw, waivers);
    const status: CheckStatus =
      violations.length > 0 || gapsFail(gaps) ? 'failed' : gapsOpen(gaps) ? 'unmeasured' : waived.length > 0 || gaps.length > 0 ? 'waived' : 'passed';
    return {check, opinions: opinions.filter(o => o.check === check).map(o => o.id), status, violations, waived: [...waived, ...warned.waived], ...(warned.violations.length > 0 ? {warnings: warned.violations} : {}), gaps};
  });
  const unmeasured = new Set(findings.flatMap(f => f.unmeasured ?? []));
  return {
    ok: results.every(r => r.status !== 'failed'),
    results,
    gaps: results.flatMap(r => r.gaps),
    waivers,
    staleWaivers: staleWaivers(findings.flatMap(f => [...f.findings, ...(f.warnings ?? [])]), waivers).filter(w => !unmeasured.has(w.opinion)),
  };
}

export function formatReport(report: CheckReport): string {
  const lines: string[] = [];
  for (const r of report.results) {
    lines.push(`${r.check}: ${r.status}`);
    for (const v of r.violations) lines.push(`  ${v.file}:${v.line}: ${v.opinion}: ${v.rule}: ${v.detail}`);
    for (const w of r.warnings ?? []) lines.push(`  warning ${w.file}:${w.line}: ${w.opinion}: ${w.rule}: ${w.detail}`);
    for (const g of r.gaps) lines.push(`  ${g.waiver ? 'waived gap' : `gap (${g.severity})`} ${g.file}: ${g.opinion}: ${g.modality}: ${g.detail}`);
    for (const w of r.waived) lines.push(`  waived ${w.file}:${w.line}: ${w.opinion} (${w.waiver.reason}; approved by ${w.waiver.approved_by})`);
  }
  for (const n of report.notRun ?? []) lines.push(`${n.check}: not run: ${n.reason}`);
  for (const w of report.staleWaivers) lines.push(`stale waiver: ${w.opinion} ${w.path} matches nothing; delete it`);
  if (report.results.length === 0) lines.push('no checks declared by the installed packs');
  return lines.join('\n');
}

export async function runChecks(projectRoot: string, pluginRoot: string, run: CommandRunner, spec?: SpecProvider, harness?: Harness, tracker?: Tracker, browser?: A11yPorts, help?: CommandHelp): Promise<CheckReport> {
  const lockPath = forgerPath(projectRoot, LOCK_PATH);
  if (!existsSync(lockPath)) throw new Error(`${LOCK_PATH} not found; run setup to install packs`);
  const lock = parseLock(readFileSync(lockPath, 'utf-8'));
  const available = loadPacks(pluginRoot);
  const ids = checksToRun(available, lock);
  const waivers = loadWaivers(projectRoot);
  const ctx: CheckContext = {projectRoot, run, spec, harness, pluginRoot, tracker, browser, help};
  const outputs = [];
  const notRun: {check: string; reason: string}[] = [];
  // One at a time: a check may serve the app, and the order of the report is the order of the lock.
  for (const check of ids) {
    const runCheck = CHECKS[check];
    if (!runCheck) continue;
    try {
      const out = await runCheck(ctx);
      outputs.push({check, ...(Array.isArray(out) ? {findings: out} : out)});
    } catch (e) {
      if (!(e instanceof MissingInputError)) throw e;
      notRun.push({check, reason: e.message});
    }
  }
  const opinions = listOpinions(available, lock);
  const report = buildReport(outputs, waivers, opinions);
  if (notRun.length === 0) return report;
  // Only a report with a fault of its own is an answer; otherwise the missing input is the whole result.
  if (report.ok) throw new MissingInputError(notRun.map(n => n.reason).join('; '));
  const unread = new Set(opinions.filter(o => notRun.some(n => n.check === o.check)).map(o => o.id));
  return {...report, staleWaivers: report.staleWaivers.filter(w => !unread.has(w.opinion)), notRun};
}

/**
 * The unwaived findings of the hooks gate, read before a worker starts: a gate
 * that is red on a clean main would cost a whole iteration to discover. Empty
 * when no installed pack declares the check, or the lock is absent.
 */
export function hooksGateProblems(projectRoot: string, pluginRoot: string, harness?: Harness): Finding[] {
  const lockPath = forgerPath(projectRoot, LOCK_PATH);
  if (!existsSync(lockPath)) return [];
  if (!checksToRun(loadPacks(pluginRoot), parseLock(readFileSync(lockPath, 'utf-8'))).includes('hooks')) return [];
  // The engine exports its own plugin folder to the workers it starts, so that is the engine the line resolves to for them.
  return applyWaivers(runHooksCheck(projectRoot, harness, {...process.env, FORGER_PLUGIN_ROOT: pluginRoot}), loadWaivers(projectRoot)).violations;
}

/** The sentence `run` and `orient` give for a red hooks gate; null when it is green. */
export function hooksGateRefusal(findings: Finding[]): string | null {
  if (findings.length === 0) return null;
  return `the hooks gate fails (${findings.map(f => `${f.file}: ${f.rule}`).join('; ')}); run \`work.ts setup\` in this repository to add what is missing, then commit it`;
}

/** As `hooksGateProblems`, for the command files a worker's harness reads from the repository. */
export function commandsGateProblems(projectRoot: string, pluginRoot: string, run: CommandRunner, harness?: Harness): Finding[] {
  const lockPath = forgerPath(projectRoot, LOCK_PATH);
  if (!existsSync(lockPath)) return [];
  if (!checksToRun(loadPacks(pluginRoot), parseLock(readFileSync(lockPath, 'utf-8'))).includes('commands')) return [];
  return applyWaivers(runCommandsCheck(projectRoot, harness ? commandFilePaths(pluginRoot, harness) : [], run), loadWaivers(projectRoot)).violations;
}

/** The sentence `run` gives for a red commands gate; null when it is green. */
export function commandsGateRefusal(findings: Finding[]): string | null {
  if (findings.length === 0) return null;
  return `the commands gate fails (${findings.map(f => `${f.file}: ${f.rule}`).join('; ')}); a worker runs from the base branch and will not have these files; see \`work.ts check commands\``;
}
