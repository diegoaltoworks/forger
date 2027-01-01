/**
 * Who may start work from an issue. A stranger can open one, so without this
 * rule anyone could spend the owner's money or put instructions in front of a
 * worker. Only a trusted account - the repository's owner or one in the config's
 * `owners` - starts work, and only on the text that account wrote or saw. Pure:
 * the caller reads the issue, with its authors, from the tracker.
 */

import {labelMatches, type WorkloopConfig} from '../../config';

/** `reply`: forger may ask questions or draft a ticket, and builds nothing. */
type StartAction = 'start' | 'reply' | 'ignore';

export interface StartDecision {
  action: StartAction;
  reason: string;
}

/** An act on an issue with the account the tracker names for it; null when it names none. */
interface IssueAct {
  author: string | null;
  at: string;
}

export interface StartIssue {
  author: string | null;
  /** The tracker says the author is a bot. */
  bot: boolean;
  open: boolean;
  labels: string[];
  /** Every change to the title or the body since the issue was opened. */
  changes: IssueAct[];
  approvals: IssueAct[];
}

export interface StartPolicy {
  trusted: string[];
  /** Label patterns whose issues are not work. */
  ignore: string[];
  /** An issue a trusted account opened, and no other account changed, needs no approval. */
  startWithoutApproval: boolean;
}

export function startPolicy(config: Pick<WorkloopConfig, 'owners' | 'tracker' | 'intake'>, repositoryOwner: string): StartPolicy {
  return {
    trusted: [repositoryOwner, ...config.owners],
    ignore: config.tracker.ignore,
    startWithoutApproval: config.intake.start_without_approval,
  };
}

const BOT_LOGIN = /^app\/|\[bot\]$/;

/** An approval holds only for a text older than it; a time that cannot be read proves nothing. */
function sawText(approval: IssueAct, changes: IssueAct[]): boolean {
  const at = Date.parse(approval.at);
  return !Number.isNaN(at) && changes.every(c => Date.parse(c.at) < at);
}

export function startDecision(issue: StartIssue, policy: StartPolicy): StartDecision {
  if (issue.bot || BOT_LOGIN.test(issue.author ?? '')) return {action: 'ignore', reason: 'a bot opened the issue'};
  if (!issue.open) return {action: 'ignore', reason: 'the issue is closed'};
  const ignored = issue.labels.find(l => policy.ignore.some(p => labelMatches(l, p)));
  if (ignored !== undefined) return {action: 'ignore', reason: `the issue has the ignored label "${ignored}"`};

  const trusted = new Set(policy.trusted.map(a => a.toLowerCase()));
  const isTrusted = (author: string | null) => author !== null && trusted.has(author.toLowerCase());

  const approvals = issue.approvals.filter(a => isTrusted(a.author));
  const holding = approvals.find(a => sawText(a, issue.changes));
  if (holding) return {action: 'start', reason: `${holding.author} approved the text as it is now`};

  const opened = isTrusted(issue.author);
  if (opened && policy.startWithoutApproval && issue.changes.every(c => isTrusted(c.author))) {
    return {action: 'start', reason: `${issue.author} opened the issue`};
  }
  if (approvals.length > 0) return {action: 'reply', reason: 'the title or the body changed after the approval: it needs a new one'};
  if (!opened) return {action: 'reply', reason: 'no trusted account opened or approved the issue'};
  return {
    action: 'reply',
    reason: policy.startWithoutApproval ? 'an account that is not trusted changed the title or the body: it needs an approval' : 'this project starts no issue without an approval',
  };
}
