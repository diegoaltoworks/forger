/**
 * Takes one issue through the start decision and the triage session and posts
 * one comment. The session only reads a disposable checkout of the base branch;
 * every write to the tracker is made here.
 */

import {existsSync} from 'fs';
import {join} from 'path';

import type {WorkloopConfig, Tier} from '../../config';
import {
  dropCheckout, fits, forgerAccounts, intakePlan, makeScratch, replyComment, sectionsBlock, spentOn, startPolicy, strangerReplies,
  utcDay, type IntakeIssue, type StartPolicy, type TerminalEvent,
} from '../../loop';
import type {AgentRunner, CapturingRunner, CommandRunner, Tracker} from '../../ports';
import {intakeIssueCommand, issueCommentsCommand, parseComments, parseIntakeIssue, parseRepository, quote, REPOSITORY_COMMAND, repositoryCommentsCommand, type Repository} from '../../tracker';
import {draftReply, intakePrompt, parseAnswer, type IntakeAnswer} from './answer';

export interface IntakeDeps {
  run: CommandRunner;
  capture: CapturingRunner;
  tracker: Tracker;
  agent: AgentRunner;
  config: WorkloopConfig;
  /** The text of the triage step the session follows. */
  method: string;
  /** Where the disposable checkout goes. */
  tmpDir: string;
  tier: Tier;
  model: string;
  now: () => number;
  newSessionId: () => string;
  /** The events the day's spend is read from. */
  events: () => TerminalEvent[];
  /** Makes a text fit to post. */
  postable: (text: string) => string;
}

export interface IntakeResult {
  issue: number;
  /** `waiting`: a limit holds the issue for a later day. */
  action: 'ignored' | 'waiting' | 'replied' | 'queued';
  reason: string;
}

function readIssue(run: CommandRunner, repo: Repository, number: number): IntakeIssue {
  const issue = parseIntakeIssue(run(intakeIssueCommand(repo, number)), number);
  return {...issue, comments: parseComments(run(issueCommentsCommand(repo, number)))};
}

/** Adds the sections below the author's words and puts the issue in the queue. */
function queue(deps: IntakeDeps, issue: IntakeIssue, sections: string): void {
  const block = sectionsBlock(sections);
  if (!issue.body.replace(/\r\n/g, '\n').trimEnd().endsWith(block)) {
    deps.tracker.apply({kind: 'body', ticket: issue.number, body: `${issue.body.trimEnd()}\n\n${block}\n`});
  }
  deps.tracker.apply({kind: 'labels', ticket: issue.number, add: [deps.config.tracker.label], remove: []});
}

function comment(deps: IntakeDeps, issue: number, text: string, trusted: boolean): void {
  deps.tracker.apply({kind: 'comment', ticket: issue, body: deps.postable(replyComment(text, trusted))});
}

async function ask(deps: IntakeDeps, issue: IntakeIssue, comments: IntakeIssue['comments']): Promise<IntakeAnswer> {
  const base = deps.config.base_branch;
  deps.run(`git fetch origin ${quote(base)}`);
  // A checkout of the base holds tracked files only, so no local secret is in the session's reach.
  const dir = makeScratch(deps.tmpDir, `intake-${issue.number}-`);
  try {
    deps.run(`git worktree add --detach ${quote(dir)} ${quote(`origin/${base}`)}`);
    let problems: string[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const result = await deps.agent.run({
        prompt: intakePrompt(deps.method, issue, comments, problems),
        sessionId: deps.newSessionId(),
        tier: deps.tier,
        model: deps.model,
        workerCommand: 'intake',
        cwd: dir,
        timeoutMinutes: deps.config.limits.timeoutMinutes,
        killGraceSeconds: deps.config.limits.killGraceSeconds,
        noWrite: true,
        readOnly: true,
        ref: base,
      });
      if (result.exitCode !== 0 || result.timedOut) throw new Error(`the session failed (exit ${result.exitCode}): ${(result.harnessError ?? result.output).slice(-500)}`);
      const answer = parseAnswer(result.reply ?? result.output, path => existsSync(join(dir, path)));
      if (!('problems' in answer)) return answer;
      problems = answer.problems;
    }
    throw new Error(`the session's answer was refused twice: ${problems.join('; ')}`);
  } finally {
    dropCheckout(deps.run, dir);
  }
}

/** Why the day's limits hold the issue, or null. */
function held(deps: IntakeDeps, repo: Repository, writers: string[], stranger: boolean): string | null {
  const day = utcDay(deps.now());
  if (stranger) {
    const posted = strangerReplies(parseComments(deps.run(repositoryCommentsCommand(repo, `${day}T00:00:00Z`))), writers, day);
    const cap = deps.config.intake.daily_replies;
    if (posted >= cap) return `the cap of ${cap} replies a day to people who are not trusted is reached`;
  }
  const limit = deps.config.limits.dailyBudget;
  if (limit !== undefined && !fits(spentOn(deps.events(), day), deps.tier.budget, limit)) return `the daily limit of $${limit} is reached`;
  return null;
}

const unchanged = (a: IntakeIssue, b: IntakeIssue): boolean => a.title === b.title && a.body === b.body && a.open === b.open;

export async function intake(deps: IntakeDeps, number: number): Promise<IntakeResult> {
  const done = (action: IntakeResult['action'], reason: string): IntakeResult => ({issue: number, action, reason});
  const repo = parseRepository(deps.run(REPOSITORY_COMMAND));
  const policy: StartPolicy = startPolicy(deps.config, repo.owner);
  const login = deps.capture('gh api user --jq .login');
  // A CI token has no user to read; forger then writes as the CI account.
  const forger = forgerAccounts(login.exitCode === 0 ? login.stdout.trim() || null : null, deps.config.tracker.loop_logins ?? []);

  const issue = readIssue(deps.run, repo, number);
  const plan = intakePlan(issue, policy, forger, deps.config.tracker.label);
  if (plan.kind === 'ignore') return done('ignored', plan.reason);
  if (plan.kind === 'queue_draft') {
    queue(deps, issue, plan.sections);
    comment(deps, number, 'Queued: the loop builds the ticket below the description.', true);
    return done('queued', 'a trusted account approved the draft');
  }

  const {decision, trustedAuthor} = plan;
  const stranger = decision.action === 'reply' && !trustedAuthor;
  const why = held(deps, repo, [...forger, ...policy.trusted], stranger);
  if (why !== null) return done('waiting', why);

  const answer = await ask(deps, issue, plan.comments);
  // The decision holds for the text that was read, so a text changed since then is read again.
  const now = readIssue(deps.run, repo, number);
  if (!unchanged(issue, now)) return done('waiting', 'the issue changed while it was read');

  if (answer.sections === null) {
    comment(deps, number, answer.reply, !stranger);
    return done('replied', answer.outcome === 'needs_more' ? 'the issue needs answers' : `the code shows ${answer.outcome.replaceAll('_', ' ')}`);
  }
  if (decision.action === 'start') {
    queue(deps, now, answer.sections);
    comment(deps, number, `${answer.reply}\n\nQueued: the loop builds the ticket below the description.`, true);
    return done('queued', decision.reason);
  }
  comment(deps, number, draftReply(answer.reply, sectionsBlock(answer.sections)), !stranger);
  return done('replied', decision.reason);
}
