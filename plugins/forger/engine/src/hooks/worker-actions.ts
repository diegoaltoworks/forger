/**
 * The actions a worker never takes because they would let it widen its own
 * way to a merge: approving or dismissing a review, starting a workflow, setting
 * a secret or a variable, editing the repository's settings, editing an issue's
 * text, labels or state, skipping or redirecting git's own hooks, and posting
 * the owner's approval. None of these is turned off by a policy file. Each
 * reads the simple command's words, so a wrapper in front of it changes
 * nothing. Pure.
 */

import {programName} from './shell';

export const REVIEW_RULE = 'review-write';
export const WORKFLOW_RULE = 'workflow-run';
export const REPO_CONFIG_RULE = 'repo-config';
export const ISSUE_EDIT_RULE = 'issue-edit';
export const GIT_HOOKS_RULE = 'git-hooks';
export const APPROVAL_RULE = 'approval-post';

export type WorkerActionRule = typeof REVIEW_RULE | typeof WORKFLOW_RULE | typeof REPO_CONFIG_RULE | typeof ISSUE_EDIT_RULE | typeof GIT_HOOKS_RULE | typeof APPROVAL_RULE;

export const WORKER_ACTION_MESSAGES: Record<WorkerActionRule, string> = {
  [REVIEW_RULE]: 'Refused: a worker does not approve or dismiss a review. The verdict is `work verify --pr <n>`; an approval is the owner\'s.',
  [WORKFLOW_RULE]: 'Refused: a worker does not start or re-run a workflow by hand. Push the branch; the checks run on their own.',
  [REPO_CONFIG_RULE]: "Refused: the repository's secrets, variables and settings are the owner's. A worker changes files in its worktree only.",
  [ISSUE_EDIT_RULE]: "Refused: a worker comments on its issue; it does not edit an issue's body, labels or state. The engine moves them (`work decline`, the merge).",
  [GIT_HOOKS_RULE]: "Refused: git's own hooks run on a worker's commit and push. Fix what a hook reports instead of skipping or redirecting it.",
  [APPROVAL_RULE]: "Refused: an approval is the owner's word. A worker never runs `approve` and never posts the approval marker, because a comment it posts is written under the owner's account.",
};

/** A line of the form `- 2026-01-02, name: approved`, the line `approve` records under Decisions. */
const APPROVAL_MARKER = /^\s*[-*]\s+\d{4}-\d{2}-\d{2},\s[^:]+:\s*(approved|approval withdrawn)\s*$/im;

/** Whether text carries the owner's approval marker. */
export function carriesApprovalMarker(text: string): boolean {
  return APPROVAL_MARKER.test(text);
}

const GH_VALUED = new Set(['-R', '--repo', '--hostname']);

/** The gh subcommand words: global flags and a per-command repository named by `-R` dropped. */
function ghWords(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i] ?? '';
    if (GH_VALUED.has(w)) i++;
    else if (!w.startsWith('--repo=') && !/^-R./.test(w) && !w.startsWith('--hostname=')) out.push(w);
  }
  return out;
}

const hasFlag = (words: string[], ...flags: string[]): boolean => words.some(w => flags.includes(w) || flags.some(f => f.startsWith('--') && w.startsWith(`${f}=`)));

/** The API method and endpoint of `gh api`, or null; every word is kept for a graphql body. */
function apiCall(args: string[]): {method: string; endpoint: string; words: string[]} | null {
  if (args[0] !== 'api') return null;
  let method: string | null = null;
  let fields = false;
  let endpoint = '';
  for (let i = 1; i < args.length; i++) {
    const w = args[i] ?? '';
    if (w === '-X' || w === '--method') method = (args[++i] ?? '').toUpperCase();
    else if (w.startsWith('--method=')) method = w.slice('--method='.length).toUpperCase();
    else if (/^-X./.test(w)) method = w.slice(2).toUpperCase();
    else if (['-f', '-F', '--field', '--raw-field', '--input'].includes(w)) {
      fields = true;
      i++;
    } else if (/^-[fF]./.test(w) || /^--(field|raw-field|input)=/.test(w)) fields = true;
    else if (['-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview'].includes(w)) i++;
    else if (!w.startsWith('-') && endpoint === '') endpoint = w;
  }
  return {method: method ?? (fields ? 'POST' : 'GET'), endpoint: endpoint.replace(/^\//, ''), words: args};
}

const REVIEW_ENDPOINT = /(^|\/)pulls\/[^/]+\/reviews(\/|$|\?)/;
const REVIEW_MUTATION = /\b(addPullRequestReview|submitPullRequestReview|dismissPullRequestReview|updatePullRequestReview|deletePullRequestReview)\b/;
const WORKFLOW_ENDPOINT = /(^|\/)actions\/(workflows\/[^/]+\/(dispatches|enable|disable)|runs\/[^/]+\/(rerun|rerun-failed-jobs|cancel|force-cancel|approve)|jobs\/[^/]+\/rerun)(\/|$|\?)|(^|\/)dispatches(\/|$|\?)/;
const SECRET_ENDPOINT = /(^|\/)(actions|dependabot|codespaces)\/(secrets|variables)(\/|$|\?)|(^|\/)environments\/[^/]+\/(secrets|variables)(\/|$|\?)/;
const SETTINGS_ENDPOINT = /^repos\/[^/]+\/[^/]+(\/(hooks|keys|collaborators|invitations|topics|transfer|actions\/permissions|environments|pages|autolinks|rulesets|branches\/[^/]+\/protection)(\/.*)?)?\/?(\?.*)?$/;
const SETTINGS_MUTATION = /\b(updateRepository|deleteRepository|archiveRepository|unarchiveRepository|transferRepository|updateRepositoryRuleset|createRepositoryRuleset|deleteRepositoryRuleset|createEnvironment|updateRepositoryWebhook)\b/;
const ISSUE_ENDPOINT = /^repos\/[^/]+\/[^/]+\/issues\/[^/]+(\/(labels(\/.*)?|lock))?\/?(\?.*)?$/;
const ISSUE_MUTATION = /\b(updateIssue|closeIssue|reopenIssue|deleteIssue|transferIssue|lockLockable|unlockLockable|addLabelsToLabelable|removeLabelsFromLabelable|pinIssue|unpinIssue|updateIssueComment|deleteIssueComment|minimizeComment)\b/;
const COMMENT_ENDPOINT = /(^|\/)(issues|pulls)\/[^/]+\/comments(\/|$|\?)|(^|\/)comments\/[^/]+(\/|$|\?)/;

/** Whether an issue edit carries only assignee flags: the claim a worker makes, which changes neither text, labels nor state. */
function onlyAssigns(args: string[]): boolean {
  const flags = args.slice(2).filter(w => w.startsWith('-'));
  return flags.length > 0 && flags.every(f => /^--(add|remove)-assignee(=|$)/.test(f));
}

/** The rule a gh command breaks among the refused actions, or null. */
function ghBreaks(words: string[], bodies: (flagNames: string[]) => string[]): WorkerActionRule | null {
  const args = ghWords(words);
  const group = args[0] ?? '';
  const sub = args[1] ?? '';
  if (group === 'pr' && sub === 'review' && hasFlag(args, '-a', '--approve')) return REVIEW_RULE;
  if (group === 'workflow' && ['run', 'enable', 'disable'].includes(sub)) return WORKFLOW_RULE;
  if (group === 'run' && ['rerun', 'cancel', 'watch-and-rerun'].includes(sub)) return WORKFLOW_RULE;
  if ((group === 'secret' || group === 'variable') && ['set', 'delete', 'remove'].includes(sub)) return REPO_CONFIG_RULE;
  if (group === 'repo' && ['edit', 'delete', 'rename', 'archive', 'unarchive', 'deploy-key', 'autolink'].includes(sub)) return REPO_CONFIG_RULE;
  if (group === 'ruleset' || group === 'extension') return null;
  if (group === 'issue') {
    if (['edit'].includes(sub) && !onlyAssigns(args)) return ISSUE_EDIT_RULE;
    if (['close', 'reopen', 'delete', 'lock', 'unlock', 'transfer', 'pin', 'unpin', 'develop'].includes(sub)) return ISSUE_EDIT_RULE;
    if (sub === 'comment' && bodies(['-b', '--body', '-F', '--body-file']).some(carriesApprovalMarker)) return APPROVAL_RULE;
  }
  if (group === 'pr' && (sub === 'comment' || sub === 'review') && bodies(['-b', '--body', '-F', '--body-file']).some(carriesApprovalMarker)) return APPROVAL_RULE;
  const api = apiCall(args);
  if (api) {
    if (/(^|\/)graphql$/.test(api.endpoint)) {
      const text = api.words.join(' ');
      if (REVIEW_MUTATION.test(text)) return REVIEW_RULE;
      if (SETTINGS_MUTATION.test(text)) return REPO_CONFIG_RULE;
      if (ISSUE_MUTATION.test(text)) return ISSUE_EDIT_RULE;
      if (carriesApprovalMarker(text) && /\b(addComment|updateIssueComment)\b/.test(text)) return APPROVAL_RULE;
      return null;
    }
    if (api.method === 'GET') return null;
    if (api.method === 'HEAD') return null;
    if (REVIEW_ENDPOINT.test(api.endpoint)) return REVIEW_RULE;
    if (WORKFLOW_ENDPOINT.test(api.endpoint)) return WORKFLOW_RULE;
    if (SECRET_ENDPOINT.test(api.endpoint)) return REPO_CONFIG_RULE;
    if (SETTINGS_ENDPOINT.test(api.endpoint)) return REPO_CONFIG_RULE;
    if (ISSUE_ENDPOINT.test(api.endpoint)) return ISSUE_EDIT_RULE;
    if (COMMENT_ENDPOINT.test(api.endpoint) || /\/issues\/[^/]+\/comments/.test(api.endpoint)) {
      if (api.words.some(w => carriesApprovalMarker(w) || carriesApprovalMarker(w.replace(/^[^=\s]*=/, '')))) return APPROVAL_RULE;
    }
  }
  return null;
}

/** The text of the body flags of a command, with a body file read through `readFile`. */
function bodyReader(words: string[], readFile?: (path: string) => string | null): (flags: string[]) => string[] {
  return flags => {
    const out: string[] = [];
    for (let i = 1; i < words.length; i++) {
      const w = words[i] ?? '';
      const eq = flags.find(f => f.startsWith('--') && w.startsWith(`${f}=`));
      const value = eq ? w.slice(eq.length + 1) : flags.includes(w) ? (words[i + 1] ?? '') : /^-[bF]./.test(w) && flags.includes(w.slice(0, 2)) ? w.slice(2) : undefined;
      if (value === undefined) continue;
      const file = flags.includes('--body-file') && (w === '--body-file' || eq === '--body-file') ? value : w === '-F' ? value : null;
      out.push(value);
      if (file !== null && readFile) {
        const text = readFile(file);
        if (text !== null) out.push(text);
      }
    }
    return out;
  };
}

/** git subcommands that run git's hooks. */
const HOOKED = new Set(['commit', 'push', 'merge', 'am', 'rebase', 'cherry-pick', 'revert']);

function hooksPathConfig(w: string): boolean {
  return /^core\.hookspath/i.test(w) || /^(--config-env=)?core\.hookspath/i.test(w);
}

/** Whether a git command skips git's hooks or points them elsewhere. */
function gitSkipsHooks(words: string[], git: {args: string[]}): boolean {
  const sub = git.args[0] ?? '';
  const cfg = words.slice(1, words.length - git.args.length);
  if (cfg.some(hooksPathConfig)) return true;
  if (sub === 'config' && git.args.slice(1).some(hooksPathConfig)) return true;
  if (!HOOKED.has(sub)) return false;
  const rest = git.args.slice(1);
  if (rest.includes('--no-verify')) return true;
  if (sub === 'commit' && rest.some(w => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(w) && !w.startsWith('--'))) return true;
  return false;
}

/** The variables that switch off or redirect git's hooks. */
const HOOK_VARS = /^(HUSKY|HUSKY_SKIP_HOOKS|GIT_CONFIG_COUNT|GIT_CONFIG_PARAMETERS|GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_CONFIG_NOSYSTEM|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+|GIT_TEMPLATE_DIR)$/;

export interface ActionContext {
  assigns?: string[];
  readFile?: (path: string) => string | null;
  gitArgs: (words: string[]) => {args: string[]} | null;
}

/** The rule a simple command breaks among the worker's refused actions; null when it breaks none. */
export function workerActionRule(words: string[], ctx: ActionContext): WorkerActionRule | null {
  if ((ctx.assigns ?? []).some(v => HOOK_VARS.test(v))) return GIT_HOOKS_RULE;
  if (words.length === 0) return null;
  const program = programName(words[0] ?? '');
  if (program === 'gh') return ghBreaks(words, bodyReader(words, ctx.readFile));
  const git = ctx.gitArgs(words);
  if (git && gitSkipsHooks(words, git)) return GIT_HOOKS_RULE;
  const at = words.findIndex((w, i) => i > 0 && w === 'approve' && /(^|\/)work(\.ts)?$|^\$/.test(words[i - 1] ?? ''));
  if (at !== -1) return APPROVAL_RULE;
  return null;
}
