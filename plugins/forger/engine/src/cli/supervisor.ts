import {hostname} from 'os';
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'fs';
import {join, relative, isAbsolute} from 'path';

import {readBaseSync, conflictAnswer, verdictFile, decideHalt, pidAlive, viewLease, standingHalt, signalStop, parseAllEvents, StatusIssueHalt, requiresVerifyStatus, handedOver, listRepoLabels, loopLabels, missingLabels, readAllVerdicts, failedDeliveries, verdictsHome, setAsideReasons, approvedByOwner, approvedMerges, issueOfTicket, ticketFromBranch, OWNER_REVIEW_LABEL, greenPrs, greenPrLine, sentBackOf, waitsForWorker, recordedDecision, readVerdicts, type GreenPr, type ListedPr} from '../loop';
import {loopAccounts} from '../config';
import {VIEWER_COMMAND} from '../backlog';
import {describeBlocked} from '../backlog';
import {detectLayout, forgerPath, jiraSettingsOf} from '../config';
import {jiraTicketLabel} from '../tracker';
import {gitignoreLines} from '../packs';
import {engineStartLine, readEngineStart} from './detach';
import {engineFacts, projectVersionLine} from './version/command';
import {quote} from '../tracker';
import {buildReport, formatReport, formatWaiting, mergedInPeriod, orient as orientPlan, failedDeliveryItems, proposedAdrs, reportPeriod, uncausedClearItems, deskIssues, deskItem, deskReviewPrs, ownerItem, planWaiting, OWNER_LABELS, lastComparedCommit, computeCiUse, supervisorLine, managerStep, processChangeItems, processChangesFromLog, readComparisons, type ProcessChangesRead, type RemoteFailure, type AdrText, type OwnerReviewPr, type MergedPrFact, type DeskItem, type WaitingIssue} from '../supervisor';
import {scheduleShares} from '../backlog';
import {hooksGateProblems, hooksGateRefusal} from '../checks';
import type {Command, CommandContext} from './command';
import {readSupervisor, supervisorAnomalies} from './supervise/lease';
import {harnessOfRoot} from './harness-of';
import {gatherCycleTime, gatherMeasures, readCiRuns, CI_RUN_LIMIT, readScheduleDecisions} from './measure';
import {reportRepos} from './multi';

const LAST_REPORT = 'last-report.json';

function lastReportAt(file: string): string | null {
  try {
    return (JSON.parse(readFileSync(file, 'utf-8')) as {at?: string}).at ?? null;
  } catch {
    return null;
  }
}

/** A ticket that cannot be read has no approval to show, so its pull request stays in the list. */
function isApproved(tracker: ReturnType<CommandContext['tracker']>, branch: string | undefined): boolean {
  const issue = issueOfTicket(ticketFromBranch(branch ?? null));
  if (issue === null) return false;
  try {
    return approvedByOwner(tracker.text(issue));
  } catch {
    return false;
  }
}

/** Where the owner reads the evidence of a desk item; the report prints none, so it asks for none. */
export interface EvidenceLinks {
  issue(issue: number): string[];
  verdict(pr: number, head: string): string | null;
}

const NO_EVIDENCE: EvidenceLinks = {issue: () => [], verdict: () => null};

/** Open issues parked for the owner and Proposed ADRs; the tracker read fails soft into one item saying so. */
function ownerWaiting(ctx: CommandContext, links: EvidenceLinks): DeskItem[] {
  const out: DeskItem[] = [];
  const tracker = ctx.tracker();
  try {
    const run = ctx.run();
    const issues: WaitingIssue[] = [];
    for (const label of OWNER_LABELS) {
      for (const i of tracker.tickets({state: 'open', label, limit: 100})) if (!issues.some(x => x.number === i.number)) issues.push(i);
    }
    const answerable = tracker.queue === 'tracker';
    out.push(...deskIssues(issues, setAsideReasons(parseAllEvents(ctx.stateStore.readEvents())), links.issue, answerable));
    const reviews = JSON.parse(run('gh pr list --state open --label owner-review --limit 100 --json number,title,url,headRefName,headRefOid')) as Array<OwnerReviewPr & {headRefName?: string; headRefOid?: string}>;
    const open = reviews.filter(p => !isApproved(tracker, p.headRefName));
    out.push(...deskReviewPrs(open.map(p => ({...p, verdict: links.verdict(p.number, p.headRefOid ?? '')})), answerable));
  } catch {
    out.push(deskItem('tracker_unread', {question: 'The issues waiting on you could not be read from the tracker', recommendation: `run \`${tracker.listCommand('needs-info')}\` yourself`, because: 'gh failed or is offline, so this list may be incomplete'}));
  }
  const dir = join(ctx.projectRoot, 'docs/adr');
  if (existsSync(dir)) {
    const adrs: AdrText[] = readdirSync(dir).filter(f => /^\d.*\.md$/.test(f)).sort((a, b) => a.localeCompare(b)).map(name => ({name, text: readFileSync(join(dir, name), 'utf-8')}));
    for (const a of adrs) out.push(...proposedAdrs([a]).map(item => deskItem('decision', item, {evidence: [`docs/adr/${a.name}`]})));
  }
  return out;
}

const PROCESS_FOLDERS = ['packs', 'templates', 'commands'];

/** The process changes merged since the last recorded comparison; unread when the checkout does not hold the engine. */
function readProcessChanges(ctx: CommandContext): ProcessChangesRead {
  const rel = relative(ctx.projectRoot, ctx.pluginRoot);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return {kind: 'unread'};
  const file = forgerPath(ctx.projectRoot, '.forger/comparisons.json');
  if (!existsSync(file)) return {kind: 'no_record'};
  const record = readComparisons(readFileSync(file, 'utf-8'));
  if (!record.ok) return {kind: 'problems', problems: record.problems.map(p => `.forger/comparisons.json: ${p}`)};
  const since = lastComparedCommit(record.entries);
  if (since === null) return {kind: 'no_record'};
  const folders = PROCESS_FOLDERS.map(f => `'${join(rel, f)}'`).join(' ');
  try {
    const log = ctx.run()(`git log --first-parent --reverse --format=%H%x09%s ${since}..origin/${ctx.config.base_branch} -- ${folders}`);
    return {kind: 'changes', value: {since, changes: processChangesFromLog(log)}};
  } catch {
    return {kind: 'problems', problems: [`git cannot read the commits since ${since}; this checkout may not have it`]};
  }
}

function haltReasonOf(file: string | null, tracker: {label: boolean; reason: string | null}): string | null {
  const d = decideHalt({label: tracker.label, labelReason: tracker.reason, file});
  return d.halted ? (file !== null && d.source === 'file' ? file : d.reason) : null;
}

/** Not fatal: an unreadable lock or waiver file leaves the gate unreported, and `run` reports it when it refuses. */
function hooksGate(ctx: CommandContext): string | null {
  try {
    return hooksGateRefusal(hooksGateProblems(ctx.projectRoot, ctx.pluginRoot, harnessOfRoot(ctx.projectRoot)));
  } catch {
    return null;
  }
}

/** Not fatal: an unreadable tracker leaves the stranded labels unreported. */
function ownerReviewFacts(ctx: CommandContext): {issues: number[]; prBranches: string[]} | undefined {
  try {
    const issues = ctx.tracker().tickets({state: 'open', label: OWNER_REVIEW_LABEL, limit: 100}).map(i => i.number);
    if (issues.length === 0) return undefined;
    const prs = JSON.parse(ctx.run()('gh pr list --state open --limit 200 --json headRefName')) as {headRefName: string}[];
    return {issues, prBranches: prs.map(p => p.headRefName)};
  } catch {
    return undefined;
  }
}

/** Open ticket pull requests that are green and unmerged; null when the code host cannot be read. */
export function readGreenPrs(ctx: CommandContext): GreenPr[] | null {
  try {
    const run = ctx.run();
    const prs = JSON.parse(run('gh pr list --state open --limit 100 --json number,headRefName,headRefOid,author,labels,statusCheckRollup')) as ListedPr[];
    const accounts = loopAccounts(run(VIEWER_COMMAND).trim(), ctx.config.tracker.loop_logins);
    const dir = verdictsHome(run, ctx.projectRoot);
    const events = parseAllEvents(ctx.stateStore.readEvents());
    return greenPrs(prs, Date.now(), accounts, OWNER_REVIEW_LABEL, (pr, head, passed) => recordedDecision(readVerdicts(dir, pr), head, passed), ctx.config.required_checks, (ticket, head) => waitsForWorker(sentBackOf(events, ticket), head));
  } catch {
    return null;
  }
}

/** Null when git reaches the remote, else the URL used and git's first error line. */
function remoteFailure(ctx: CommandContext, base: string): RemoteFailure | null {
  const capture = ctx.capture();
  const url = capture('git remote get-url origin');
  if (url.exitCode !== 0) return null;
  const r = capture(`git ls-remote origin ${quote(`refs/heads/${base}`)}`);
  if (r.exitCode === 0) return null;
  const error = (r.stderr || r.stdout).split('\n').map(l => l.trim()).find(l => l !== '') ?? `exit ${r.exitCode}`;
  return {url: url.stdout.trim(), error};
}

/** The facts and the decision of `orient`, which `supervise` acts on as well. */
export function readOrient(ctx: CommandContext) {
  const {projectRoot, config, runner} = ctx;
  const status = runner.statusReport();
  const haltFile = join(projectRoot, config.paths.halt);
  const branch = ctx.run()('git branch --show-current');
  let missing: string[] | undefined;
  let requiresVerify: boolean | null | undefined;
  let ownerReview: {issues: number[]; prBranches: string[]} | undefined;
  if (ctx.tracker().queue === 'tracker') {
    ownerReview = ownerReviewFacts(ctx);
    requiresVerify = requiresVerifyStatus(ctx.capture(), config.base_branch);
    try {
      missing = missingLabels(loopLabels(config.tracker.label), listRepoLabels(ctx.tracker())).map(l => l.name);
    } catch {
      missing = undefined;
    }
  }
  const lease = viewLease(ctx.stateStore.readLease(), new Date(), {host: hostname(), isAlive: pidAlive});
  const events = parseAllEvents(ctx.stateStore.readEvents());
  const plan = orientPlan({
    stopped: signalStop(events),
    lease,
    baseSync: readBaseSync(ctx.run(), config.base_branch, gitignoreLines(detectLayout(projectRoot).dir)),
    backlogAnomalies: ctx.backlog.report().anomalies,
    blockers: ctx.backlog.blocked().map(b => describeBlocked([b])),
    missingLabels: missing,
    ownerReview,
    requiresVerify,
    hooksGate: hooksGate(ctx),
    remote: remoteFailure(ctx, config.base_branch),
    status,
    haltReason: haltReasonOf(
      existsSync(haltFile) ? readFileSync(haltFile, 'utf-8') : null,
      ctx.tracker().queue === 'tracker' ? new StatusIssueHalt(ctx.tracker()).read() : {label: false, reason: null}
    ),
    branch,
    baseBranch: config.base_branch,
  });
  return {status, plan, branch, events};
}

/** What the checkout, the tracker and the events record as waiting, beside what the orient plan says. */
function recordedWaiting(ctx: CommandContext, events: ReturnType<typeof readOrient>['events'], processChanges: ProcessChangesRead, links: EvidenceLinks): DeskItem[] {
  const delivered = failedDeliveries(events);
  return [
    ...ownerWaiting(ctx, links),
    ...uncausedClearItems(events).map(item => deskItem('uncaused_clear', item)),
    ...failedDeliveryItems(events).map((item, n) => deskItem('failed_delivery', item, {number: delivered[n] ?? null})),
    ...processChangeItems(processChanges).map(item => deskItem('process_change', item, {evidence: ['.forger/comparisons.json']})),
  ];
}

/** Every item of the report's waiting-on-the-owner list, in its order, with evidence and answers. Writes nothing. */
export function deskWaiting(ctx: CommandContext, links: EvidenceLinks): DeskItem[] {
  const {plan, events} = readOrient(ctx);
  const halt = standingHalt(events);
  const conflict = conflictAnswer(plan.reason);
  const planned = planWaiting(plan, halt?.event ?? null).map(({kind, item}) => {
    if (kind !== 'halt') return deskItem(kind, item);
    const number = issueOfTicket(halt?.ticket ?? null);
    return deskItem(kind, item, {number, ticket: number, evidence: number === null ? [] : links.issue(number), answer: conflict ? [conflict] : ['resume --cause <issue>', 'resume --not-a-defect "<why>"']});
  });
  return [...planned, ...recordedWaiting(ctx, events, readProcessChanges(ctx), links)];
}

/** The evidence of the desk: the ticket's address, and the verdict record of a pull request's head when this machine has it. */
export function evidenceLinks(ctx: CommandContext): EvidenceLinks {
  const jira = jiraSettingsOf(ctx.config);
  let repo: string | null | undefined;
  const repoUrl = (): string | null => {
    if (repo === undefined) {
      try {
        repo = ctx.run()('gh repo view --json url --jq .url').trim() || null;
      } catch {
        repo = null;
      }
    }
    return repo;
  };
  return {
    issue(n) {
      if (jira) return [jiraTicketLabel(jira, `issue-${n}`)];
      const url = repoUrl();
      return [url === null ? `#${n}` : `${url}/issues/${n}`];
    },
    verdict(pr, head) {
      try {
        const file = verdictFile(verdictsHome(ctx.run(), ctx.projectRoot), pr, head);
        return existsSync(file) ? file : null;
      } catch {
        return null;
      }
    },
  };
}

/** What the report is built from that decides who waits on the owner. */
function waitingInputs(ctx: CommandContext, {status, plan, branch, events}: ReturnType<typeof readOrient>, processChanges: ProcessChangesRead) {
  const jira = jiraSettingsOf(ctx.config);
  return {
    ownerWaiting: recordedWaiting(ctx, events, processChanges, NO_EVIDENCE).map(ownerItem),
    ticketLabel: jira ? (t: string) => jiraTicketLabel(jira, t) : undefined,
    status,
    plan,
    haltKind: standingHalt(events)?.event ?? null,
    branch,
    baseBranch: ctx.config.base_branch,
  };
}

/** The report's waiting-on-the-owner section alone, without moving the last-report marker. */
export function waitingSection(ctx: CommandContext): string {
  return formatWaiting(buildReport(waitingInputs(ctx, readOrient(ctx), readProcessChanges(ctx))).waiting_on_owner).join('\n');
}

function supervise(which: 'orient' | 'report') {
  return (ctx: CommandContext): void => {
    const {values, projectRoot, config} = ctx;
    const cleared = which === 'orient' ? ctx.runner.reconcile() : [];
    const oriented = readOrient(ctx);
    const {plan, events} = oriented;
    const marker = join(projectRoot, config.paths.output, LAST_REPORT);
    const period = reportPeriod(values.since, lastReportAt(marker));
    let merged: string[] | undefined;
    if (which === 'report') {
      try {
        const prs = (JSON.parse(ctx.run()('gh pr list --state merged --limit 200 --json number,title,mergedAt')) as MergedPrFact[]);
        merged = mergedInPeriod(prs, period, approvedMerges(events));
      } catch {
        merged = undefined;
      }
    }
    const processChanges = which === 'report' ? readProcessChanges(ctx) : ({kind: 'unread'} as ProcessChangesRead);
    const supervisor = which === 'orient' ? readSupervisor(ctx) : null;
    const greenPrList = which === 'orient' && ctx.tracker().queue === 'tracker' ? readGreenPrs(ctx) : null;
    const anomalies = which === 'orient' ? [...plan.anomalies, ...supervisorAnomalies(ctx, supervisor)] : plan.anomalies;
    const ciRuns = which === 'report' ? readCiRuns(ctx) : null;
    const engine = which === 'orient' ? engineFacts(ctx, ctx.runner.runningEngineFolder()) : null;
    const decisions = which === 'report' ? readScheduleDecisions(ctx) : [];
    const scheduling = values.from !== 'branch' && (config.parallelism > 1 || decisions.length > 0) ? scheduleShares(decisions, period.since) : undefined;
    const out = engine !== null ? {engine, ...plan, anomalies, green_prs: greenPrList ?? [], cleared, engine_start: readEngineStart(ctx), supervisor, manager_step: managerStep(supervisor)} : buildReport({
          ...waitingInputs(ctx, oriented, processChanges),
          processChanges: processChanges.kind === 'changes' ? processChanges.value : null,
          merged,
          period,
          scheduling,
          measures: gatherMeasures(ctx, ciRuns),
          ciUse: ciRuns === null ? null : computeCiUse(ciRuns, period, CI_RUN_LIMIT),
          cycleTime: gatherCycleTime(ctx, period),
          recovered: events.filter(e => e.event === 'recovered').map(e => `${e.ticket ?? 'no ticket'}: ${e.reason ?? 'recovered'} (${e.at})`),
          flakyGates: events.filter(e => e.event === 'flaky_gate').map(e => e.reason ?? 'unnamed gate'),
          handedOver: handedOver(readAllVerdicts(verdictsHome(ctx.run(), projectRoot)), config.limits.maxVerifyRounds),
        });
    if (which === 'report' && values.since === undefined) {
      mkdirSync(join(projectRoot, config.paths.output), {recursive: true});
      writeFileSync(marker, JSON.stringify({at: new Date().toISOString()}));
    }
    if (values.json) ctx.out(JSON.stringify(out));
    else if (which === 'report') ctx.out(formatReport(out as ReturnType<typeof buildReport>));
    else ctx.out([...cleared.map(c => `cleared ${c}`), `${plan.action}: ${plan.reason}`, ...(greenPrList ?? []).map(g => greenPrLine(g)), `engine ${engine?.version ?? 'unknown'} at ${engine?.folder}`, projectVersionLine(engine?.project_version ?? null), engineStartLine(ctx), supervisor ? supervisorLine(supervisor) : `manager step: ${managerStep(supervisor)} - no supervisor holds this loop; run \`supervise --repos ${projectRoot} --detach\``, ...anomalies.map(a => `! ${a}`)].join('\n'));
  };
}

export const orient: Command = {
  name: 'orient',
  needs: 'loop',
  flags: ['json', 'from'],
  help: '  orient [--json] [--from local|branch]  What the manager should do on arrival: surface_halt, attach, start, nothing_to_do; and whether a supervisor holds the loop, with manager_step start_supervisor when none does',
  run: supervise('orient'),
};

export const report: Command = {
  name: 'report',
  needs: 'none',
  flags: ['json', 'since', 'from', 'repos'],
  help: '  report [--json] [--since DATE] [--from local|branch] [--repos PATH,PATH]  One report across the loops at those paths, every item tagged by repository. Merged since the last report (or --since), in progress (real branch), next, waiting on the owner (needs-info, needs-human, needs-triage issues and Proposed ADRs); cost per merged ticket, rework rate, escaped defects, owner interventions; the cycle time of the period\'s runs and the commands one run repeated; per ticket, the pushes that started CI and the runs they started; the share of the period\'s scheduling decisions by reason; the process changes (packs, templates, commands) merged since the last recorded comparison of two replays',
  run(ctx) {
    if (ctx.values.repos !== undefined) return reportRepos(ctx);
    void ctx.runner;
    return supervise('report')(ctx);
  },
};
