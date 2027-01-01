/**
 * The one GitHub token a sandboxed run gets, scoped to its repository: read from a variable, or minted
 * from a GitHub App installation for that repository alone, so it expires on its own. The network is the
 * injected `GithubApi`; the real one is `fetchGithubApi`.
 */

import type {CommitAuthor, WorkloopConfig} from '../config';
import {appJwt, repoSlug} from './credentials';

interface GithubResponse {
  status: number;
  body: unknown;
}

export interface GithubApi {
  request(method: 'GET' | 'POST', path: string, bearer: string, body?: unknown): Promise<GithubResponse>;
}

export const fetchGithubApi: GithubApi = {
  async request(method, path, bearer, body) {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {Authorization: `Bearer ${bearer}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'forger'},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {status: res.status, body: await res.json().catch(() => null)};
  },
};

/** `appSlug` names the GitHub App that minted the token. */
export type TokenResult = {ok: true; token: string | null; appSlug?: string} | {ok: false; error: string};

export interface TokenInput {
  github: WorkloopConfig['credentials']['github'];
  env: Record<string, string | undefined>;
  origin: string;
  api: GithubApi;
  nowSeconds: number;
  /** The run only reads: the token cannot write. */
  readOnly?: boolean | undefined;
  /** The engine's own token for posting a commit status, and for nothing else. */
  statusOnly?: boolean | undefined;
}

const READ_PERMISSIONS = {contents: 'read', pull_requests: 'read', issues: 'read', checks: 'read', statuses: 'read', metadata: 'read'};

const STATUS_PERMISSIONS = {statuses: 'write', metadata: 'read'};

/**
 * What a worker's token may do: what the installation may, but never write a
 * status or a check, which would let it post the required check as the app, and
 * never administer the repository. Undefined when GitHub did not say what the
 * installation may do.
 */
function workerPermissions(installed: unknown): Record<string, string> | undefined {
  if (!installed || typeof installed !== 'object') return undefined;
  const kept = Object.entries(installed as Record<string, string>).filter(([name]) => name !== 'administration');
  return Object.fromEntries(kept.map(([name, level]) => [name, name === 'statuses' || name === 'checks' ? 'read' : level]));
}

const field = (body: unknown, key: string): unknown => (body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined);

/** The run's GitHub token: null when the source is a variable that is not set (the run then cannot push). */
export async function githubToken(input: TokenInput): Promise<TokenResult> {
  const {github, env, origin, api, nowSeconds, readOnly, statusOnly} = input;
  if (github.source === 'env') return {ok: true, token: env[readOnly ? github.read_variable : github.variable] || null};
  const slug = repoSlug(origin);
  if (!slug) return {ok: false, error: `a GitHub App token needs a github.com remote, and ${origin || 'no origin'} is not one`};
  const appId = env[github.app_id_variable];
  const key = env[github.app_key_variable];
  if (!appId || !key) return {ok: false, error: `a GitHub App token needs ${github.app_id_variable} and ${github.app_key_variable} in the environment`};
  const jwt = appJwt(appId, key.replace(/\\n/g, '\n'), nowSeconds);
  const found = await api.request('GET', `/repos/${slug.owner}/${slug.name}/installation`, jwt);
  const installation = field(found.body, 'id');
  if (found.status !== 200 || typeof installation !== 'number') return {ok: false, error: `the GitHub App is not installed on ${slug.owner}/${slug.name} (HTTP ${found.status})`};
  const permissions = statusOnly ? STATUS_PERMISSIONS : readOnly ? READ_PERMISSIONS : workerPermissions(field(found.body, 'permissions'));
  const minted = await api.request('POST', `/app/installations/${installation}/access_tokens`, jwt, {repositories: [slug.name], ...(permissions ? {permissions} : {})});
  const token = field(minted.body, 'token');
  if (minted.status !== 201 || typeof token !== 'string') return {ok: false, error: `GitHub refused an installation token for ${slug.owner}/${slug.name} (HTTP ${minted.status})`};
  const appSlug = field(found.body, 'app_slug');
  return {ok: true, token, ...(typeof appSlug === 'string' && appSlug !== '' ? {appSlug} : {})};
}

/** The bot account of a GitHub App as a commit author. Without the account's number GitHub may not link the commit, but it still names the App. */
export async function appAuthor(api: GithubApi, appSlug: string, token: string): Promise<CommitAuthor> {
  const name = `${appSlug}[bot]`;
  const id = await api.request('GET', `/users/${encodeURIComponent(name)}`, token).then(
    r => (r.status === 200 ? field(r.body, 'id') : undefined),
    () => undefined
  );
  return {name, email: `${typeof id === 'number' ? `${id}+` : ''}${name}@users.noreply.github.com`};
}

/** Posts a commit status as the project's GitHub App; null when it was set, else why not. */
export async function postStatusAsApp(input: Omit<TokenInput, 'readOnly' | 'statusOnly'>, head: string, status: {state: string; context: string; description: string}): Promise<string | null> {
  const minted = await githubToken({...input, statusOnly: true});
  if (!minted.ok) return minted.error;
  const slug = repoSlug(input.origin);
  if (!slug || !minted.token) return 'no GitHub App token for this repository';
  const posted = await input.api.request('POST', `/repos/${slug.owner}/${slug.name}/statuses/${head}`, minted.token, status);
  return posted.status === 201 ? null : `GitHub refused the status (HTTP ${posted.status})`;
}
