/** The Tracker port over GitHub, through the two runners a command is handed. */

import {capturing, type ApprovalProof, type CapturingRunner, type CommandResult, type CommandRunner, type QueueHome, type TicketFacts, type TicketState, type Tracker, type TrackerWrite, type WholeResult} from '../ports';
import {githubCommand, githubRead} from './github-command';
import {quote} from './quote';
import {factsCommand, openTicketsCommand, parseFacts, parseOpenTickets, parseTicketLinks, ticketLinksCommand} from './github-graphql';

function lines(out: string): string[] {
  return out.split('\n').map(l => l.trim()).filter(Boolean);
}

interface RepoView {
  owner: {login: string};
  name: string;
}

interface IssueHistory {
  data: {
    repository: {
      issue: {
        author: {login: string} | null;
        createdAt: string;
        body: string;
        userContentEdits: {nodes: Array<{createdAt: string; editor: {login: string} | null; diff: string | null}>};
      };
    };
  };
}

/**
 * Reads what proves an approval of issue `issue` from GitHub: who owns the
 * repository, the issue's comments with their authors, and its body's edit
 * history. Null when any of it cannot be read, so the caller treats the
 * approval as unproved.
 */
function readApprovalProof(run: CommandRunner, issue: number, configOwners: string[]): ApprovalProof | null {
  try {
    const repo = JSON.parse(run('gh repo view --json owner,name')) as RepoView;
    const comments = JSON.parse(run(`gh api --paginate --slurp repos/${repo.owner.login}/${repo.name}/issues/${issue}/comments`) as string) as Array<Array<{user: {login: string} | null; created_at: string; body: string | null}>>;
    const query = `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){author{login} createdAt body userContentEdits(first:100){nodes{createdAt editor{login} diff}}}}}`;
    const history = JSON.parse(run(`gh api graphql -f query=${quote(query)} -F owner=${quote(repo.owner.login)} -F name=${quote(repo.name)} -F n=${issue}`)) as IssueHistory;
    const found = history.data.repository.issue;
    const edits = found.userContentEdits.nodes.map(n => ({author: n.editor?.login ?? '', at: n.createdAt, text: n.diff ?? ''}));
    return {
      owners: [repo.owner.login, ...configOwners],
      comments: comments.flat().map(c => ({author: c.user?.login ?? '', at: c.created_at, text: c.body ?? ''})),
      body: found.body,
      edits: edits.length > 0 ? edits : [{author: found.author?.login ?? '', at: found.createdAt, text: found.body}],
    };
  } catch {
    return null;
  }
}

export function githubTracker(run: CommandRunner, capture: CapturingRunner = capturing(run), queue: QueueHome = 'tracker', baseBranch?: string): Tracker {
  /** The plain runner unless the caller asks for the whole result. */
  function call(cmd: string): string;
  function call(cmd: string, how: WholeResult): CommandResult;
  function call(cmd: string, how?: WholeResult): string | CommandResult {
    return how ? capture(cmd) : run(cmd);
  }
  return {
    queue,
    text: ((n: number, how?: WholeResult) => (how ? call(githubRead.text(n), how) : call(githubRead.text(n)))) as Tracker['text'],
    facts(n): TicketFacts {
      const data = JSON.parse(call(githubRead.facts(n))) as {labels?: Array<{name: string}>; body?: string};
      return {labels: (data.labels ?? []).map(l => l.name), body: data.body ?? ''};
    },
    title: n => call(githubRead.title(n)).trim(),
    labels: n => lines(call(githubRead.labels(n))),
    state(n): TicketState {
      const data = JSON.parse(call(githubRead.state(n))) as {state?: string; closedByPullRequestsReferences?: Array<{number?: number}>};
      return {state: data.state ?? 'UNKNOWN', closedBy: (data.closedByPullRequestsReferences ?? []).map(r => r.number).filter((x): x is number => typeof x === 'number')};
    },
    lastComment: (n, notStartingWith) => call(githubRead.lastComment(n, notStartingWith)).trim(),
    exists: n => call(githubRead.exists(n), {whole: true}).exitCode === 0,
    list: q => JSON.parse(call(githubRead.list(q))) as Array<{number: number; title: string}>,
    tickets: q =>
      (JSON.parse(call(githubRead.tickets(q))) as Array<{number: number; title: string; labels: Array<{name: string}>; body?: string}>).map(i => ({number: i.number, title: i.title, labels: i.labels.map(l => l.name), body: i.body ?? ''})),
    openTickets(label) {
      const r = call(openTicketsCommand(label), {whole: true});
      if (r.exitCode !== 0) throw new Error(lines(r.stderr).join(' ') || `gh exited ${r.exitCode}`);
      return parseOpenTickets(r.stdout);
    },
    links: n => parseTicketLinks(call(ticketLinksCommand(n)), n),
    ticketFacts: numbers => parseFacts(call(factsCommand(numbers)), baseBranch),
    listCommand: label => githubRead.listing(label),
    approvalProof: (n, owners) => (queue === 'tracker' ? readApprovalProof(run, n, owners) : null),
    repoLabels: () => lines(call(githubRead.repoLabels())),
    account: ((how?: WholeResult) => (how ? call(githubRead.account(), how) : call(githubRead.account()))) as Tracker['account'],
    moveStatus: () => [],
    apply: ((write: TrackerWrite, how?: WholeResult) => (how ? call(githubCommand(write), how) : call(githubCommand(write)))) as Tracker['apply'],
  };
}
