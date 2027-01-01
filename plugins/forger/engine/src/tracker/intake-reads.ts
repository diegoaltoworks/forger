/** The GitHub reads `intake` needs: one issue with its history, and comments with their authors. Pure. */

import {quote} from './quote';

const ISSUE_QUERY =
  'query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){issue(number:$n){state title body createdAt author{login __typename} labels(first:100){nodes{name}} userContentEdits(first:100){pageInfo{hasNextPage} nodes{createdAt editor{login} diff}} timelineItems(first:100,itemTypes:RENAMED_TITLE_EVENT){pageInfo{hasNextPage} nodes{... on RenamedTitleEvent{createdAt actor{login}}}}}}}';

export const REPOSITORY_COMMAND = 'gh repo view --json owner,name';

export interface Repository {
  owner: string;
  name: string;
}

export function parseRepository(out: string): Repository {
  const view = JSON.parse(out) as {owner: {login: string}; name: string};
  return {owner: view.owner.login, name: view.name};
}

export function intakeIssueCommand(repo: Repository, issue: number): string {
  return `gh api graphql -f query=${quote(ISSUE_QUERY)} -F owner=${quote(repo.owner)} -F name=${quote(repo.name)} -F n=${issue}`;
}

export function issueCommentsCommand(repo: Repository, issue: number): string {
  return `gh api --paginate --slurp repos/${repo.owner}/${repo.name}/issues/${issue}/comments`;
}

/** The comments on every issue of the repository changed since a time. */
export function repositoryCommentsCommand(repo: Repository, since: string): string {
  return `gh api --paginate --slurp ${quote(`repos/${repo.owner}/${repo.name}/issues/comments?since=${since}`)}`;
}

export function parseComments(out: string): Array<{author: string | null; at: string; text: string}> {
  const pages = JSON.parse(out) as Array<Array<{user: {login: string} | null; created_at: string; body: string | null}>>;
  return pages.flat().map(c => ({author: c.user?.login ?? null, at: c.created_at, text: c.body ?? ''}));
}

interface Page<T> {
  pageInfo: {hasNextPage: boolean};
  nodes: T[];
}

interface IssueAnswer {
  data: {
    repository: {
      issue: {
        state: string;
        title: string;
        body: string;
        createdAt: string;
        author: {login: string; __typename: string} | null;
        labels: {nodes: Array<{name: string}>};
        userContentEdits: Page<{createdAt: string; editor: {login: string} | null; diff: string | null}>;
        timelineItems: Page<{createdAt: string; actor: {login: string} | null}>;
      } | null;
    };
  };
}

/** The issue as GitHub answered it; throws when there is no such issue. */
export function parseIntakeIssue(out: string, number: number) {
  const found = (JSON.parse(out) as IssueAnswer).data.repository.issue;
  if (!found) throw new Error(`there is no issue #${number}`);
  return {
    number,
    title: found.title,
    body: found.body,
    author: found.author?.login ?? null,
    bot: found.author?.__typename === 'Bot',
    open: found.state === 'OPEN',
    labels: found.labels.nodes.map(l => l.name),
    createdAt: found.createdAt,
    versions: found.userContentEdits.nodes.map(n => ({author: n.editor?.login ?? null, at: n.createdAt, text: n.diff})),
    renames: found.timelineItems.nodes.map(n => ({author: n.actor?.login ?? null, at: n.createdAt})),
    complete: !found.userContentEdits.pageInfo.hasNextPage && !found.timelineItems.pageInfo.hasNextPage,
  };
}
