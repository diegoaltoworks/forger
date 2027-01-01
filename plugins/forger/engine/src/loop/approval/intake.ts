/**
 * What intake does with one issue: which comments approve it, which edits count
 * as changes, and whether there is anything to answer. Pure; the caller reads
 * the issue from the tracker.
 */

import {startDecision, type StartDecision, type StartPolicy} from './start';

/** The words a trusted account writes, as the first line of a comment, to start work from an issue. */
export const START_WORDS = 'forger: start';

const MARKER = '<!-- forger:intake -->';
const STRANGER_MARKER = '<!-- forger:intake untrusted -->';
const SECTIONS_OPEN = '<!-- forger:intake-sections -->';
const SECTIONS_CLOSE = '<!-- /forger:intake-sections -->';
/** The account a CI workflow writes as. */
const CI_ACCOUNT = 'github-actions';

export interface IntakeComment {
  author: string | null;
  at: string;
  text: string;
}

/** A version of the issue's body, with who saved it. */
interface BodyVersion {
  author: string | null;
  at: string;
  text: string | null;
}

export interface IntakeIssue {
  number: number;
  title: string;
  body: string;
  author: string | null;
  bot: boolean;
  open: boolean;
  labels: string[];
  createdAt: string;
  versions: BodyVersion[];
  renames: Array<{author: string | null; at: string}>;
  /** False when the tracker gave only a part of the history. */
  complete: boolean;
  comments: IntakeComment[];
}

const lines = (text: string): string[] => text.replace(/\r\n/g, '\n').trim().split('\n');

const login = (name: string): string => name.toLowerCase().replace(/^app\/|\[bot\]$/g, '');

const isOneOf = (author: string | null, accounts: string[]): boolean => author !== null && accounts.some(a => login(a) === login(author));

/** The accounts forger writes as on this project. */
export function forgerAccounts(account: string | null, loopLogins: string[]): string[] {
  return [CI_ACCOUNT, ...(account ? [account] : []), ...loopLogins];
}

/** The block of ticket sections forger adds below the author's words. */
export function sectionsBlock(sections: string): string {
  return `${SECTIONS_OPEN}\n${sections.trim()}\n${SECTIONS_CLOSE}`;
}

function sectionsIn(text: string): string | null {
  const from = text.indexOf(SECTIONS_OPEN);
  const to = text.lastIndexOf(SECTIONS_CLOSE);
  return from === -1 || to < from ? null : text.slice(from + SECTIONS_OPEN.length, to).trim();
}

/** Whether `next` is `previous` with one block of forger's sections added below it and nothing else. */
function onlyAddsSections(previous: string | null, next: string | null): boolean {
  if (previous === null || next === null) return false;
  const before = lines(previous).join('\n');
  const after = lines(next).join('\n');
  if (!after.startsWith(before)) return false;
  const added = after.slice(before.length).trim();
  return added.startsWith(SECTIONS_OPEN) && added.endsWith(SECTIONS_CLOSE) && added.indexOf(SECTIONS_CLOSE) === added.length - SECTIONS_CLOSE.length;
}

/** Every change to the title or the body since the issue was opened, less the sections forger added itself. */
function changesOf(issue: IntakeIssue, forger: string[]): Array<{author: string | null; at: string}> {
  const versions = [...issue.versions].sort((a, b) => a.at.localeCompare(b.at));
  const edits = versions.filter((v, i) => {
    if (i === 0 && v.at === issue.createdAt) return false;
    return !(isOneOf(v.author, forger) && onlyAddsSections(versions[i - 1]?.text ?? null, v.text));
  });
  // A history cut short may hide a change, so it counts as one that nothing can approve.
  const unread = issue.complete ? [] : [{author: null, at: ''}];
  return [...edits, ...issue.renames, ...unread].map(({author, at}) => ({author, at}));
}

const approvalsIn = (comments: IntakeComment[]) => comments.filter(c => lines(c.text)[0]?.trim() === START_WORDS).map(({author, at}) => ({author, at}));

const isReply = (c: IntakeComment, writers: string[]): boolean => [MARKER, STRANGER_MARKER].includes(lines(c.text)[0] ?? '') && isOneOf(c.author, writers);

/** The replies to people who are not trusted that forger posted on a UTC day. */
export function strangerReplies(comments: IntakeComment[], writers: string[], day: string): number {
  return comments.filter(c => c.at.startsWith(day) && lines(c.text)[0] === STRANGER_MARKER && isOneOf(c.author, writers)).length;
}

/** The text of a reply, marked so that a later run knows it and counts it. */
export function replyComment(text: string, trusted: boolean): string {
  return `${trusted ? MARKER : STRANGER_MARKER}\n${text.trim()}\n`;
}

export type IntakePlan =
  | {kind: 'ignore'; reason: string}
  /** A trusted account approved the draft forger posted, so that draft is queued as it was read. */
  | {kind: 'queue_draft'; sections: string}
  | {
      kind: 'ask';
      decision: StartDecision;
      trustedAuthor: boolean;
      /** The comments the session may read. */
      comments: IntakeComment[];
    };

export function intakePlan(issue: IntakeIssue, policy: StartPolicy, forger: string[], queueLabel: string): IntakePlan {
  const changes = changesOf(issue, forger);
  const approvals = approvalsIn(issue.comments);
  const decision = startDecision({...issue, changes, approvals}, policy);
  if (decision.action === 'ignore') return {kind: 'ignore', reason: decision.reason};
  if (issue.labels.includes(queueLabel)) return {kind: 'ignore', reason: 'the issue is already in the queue'};

  const trusted = (author: string | null) => isOneOf(author, policy.trusted);
  const writers = [...forger, ...policy.trusted];
  const replies = issue.comments.filter(c => isReply(c, writers));
  const last = replies.map(c => c.at).sort().at(-1);
  const others = issue.comments.filter(c => !isReply(c, writers) && (trusted(c.author) || c.author === issue.author));
  const news = [issue.createdAt, ...changes.map(c => c.at), ...others.map(c => c.at), ...approvals.filter(a => trusted(a.author)).map(a => a.at)];
  if (last !== undefined && news.every(at => at < last)) return {kind: 'ignore', reason: 'nothing changed since forger answered'};

  const approvedAt = approvals.filter(a => trusted(a.author)).map(a => a.at).sort().at(-1);
  const draft = replies.find(c => c.at === last);
  const sections = draft ? sectionsIn(draft.text) : null;
  if (decision.action === 'start' && sections !== null && approvedAt !== undefined && last !== undefined && approvedAt > last && changes.every(c => c.at !== '' && c.at < last)) {
    return {kind: 'queue_draft', sections};
  }

  // Words written after the approval, or by a stranger on an issue that needs none, must not shape a ticket a worker builds.
  const comments = decision.action === 'reply' ? others : others.filter(c => trusted(c.author) || (approvedAt !== undefined && c.at < approvedAt));
  return {kind: 'ask', decision, trustedAuthor: trusted(issue.author), comments};
}
