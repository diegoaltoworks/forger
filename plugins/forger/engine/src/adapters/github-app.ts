/**
 * The account the project's GitHub App opens pull requests as. Only the App itself can say its name, over
 * the network, while the backlog is read synchronously: so the question is asked in a child process, which
 * is this file run as a script. The id and the key stay in the environment and off its command line.
 */

import type {WorkloopConfig} from '../config';
import {appJwt} from './credentials';
import {fetchGithubApi, type GithubApi} from './github-token';

type GithubCredentials = WorkloopConfig['credentials']['github'];
type Env = Record<string, string | undefined>;
type AppLogin = {login: string} | {error: string};

const ASK_LIMIT_MS = 20_000;

function appKeys(github: GithubCredentials, env: Env): {id: string; key: string} | null {
  const id = env[github.app_id_variable];
  const key = env[github.app_key_variable];
  return id && key ? {id, key: key.replace(/\\n/g, '\n')} : null;
}

/** The App's login as `gh` names the author of its pull requests, `app/<slug>`; no user can hold such a name. */
export async function readAppLogin(input: {github: GithubCredentials; env: Env; api: GithubApi; nowSeconds: number}): Promise<AppLogin> {
  const keys = appKeys(input.github, input.env);
  if (!keys) return {error: 'its id or its key is not in the environment'};
  try {
    const {status, body} = await input.api.request('GET', '/app', appJwt(keys.id, keys.key, input.nowSeconds));
    if (status !== 200) return {error: `GitHub answered HTTP ${status}`};
    const slug = (body as {slug?: unknown} | null)?.slug;
    return typeof slug === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(slug) ? {login: `app/${slug}`} : {error: 'GitHub gave no name for the app'};
  } catch (e) {
    return {error: (e as Error).message};
  }
}

function askInChild(github: GithubCredentials, env: Env): AppLogin {
  const child = Bun.spawnSync([process.execPath, import.meta.path, github.app_id_variable, github.app_key_variable], {cwd: import.meta.dir, env, stdout: 'pipe', stderr: 'pipe', timeout: ASK_LIMIT_MS});
  return parseAnswer(child.stdout.toString(), child.exitCode);
}

/** What the child printed; a child that was ended at the limit has no exit code. Pure. */
export function parseAnswer(printed: string, exitCode: number | null): AppLogin {
  try {
    return JSON.parse(printed) as AppLogin;
  } catch {
    return {error: exitCode === null ? 'GitHub did not answer in time' : `the read ended with exit ${exitCode}`};
  }
}

/** By app id: a name that was read holds for the whole process, whichever repository asks. */
const known = new Map<string, string>();

/**
 * Reads the App's login when it is first needed. Null when the project has no App, when this process does not
 * hold its id and key, and when GitHub does not say; the last is told through `warn` and asked again next time.
 */
export function appLoginReader(github: GithubCredentials, env: Env, warn: (line: string) => void, ask: (github: GithubCredentials, env: Env) => AppLogin = askInChild): () => string | null {
  let told = false;
  return () => {
    const keys = github.source === 'app' ? appKeys(github, env) : null;
    if (!keys) return null;
    const before = known.get(keys.id);
    if (before !== undefined) return before;
    const answer = ask(github, env);
    if ('login' in answer) {
      known.set(keys.id, answer.login);
      return answer.login;
    }
    if (!told) warn(`The name of the GitHub App could not be read, so its pull requests count as another account's: ${answer.error}`);
    told = true;
    return null;
  };
}

/** What this file prints when it runs as the child: the answer, from the names of the two variables. */
export async function answerAsChild(names: string[], env: Env, api: GithubApi): Promise<string> {
  const [app_id_variable = '', app_key_variable = ''] = names;
  const github: GithubCredentials = {source: 'app', variable: '', read_variable: '', app_id_variable, app_key_variable};
  return JSON.stringify(await readAppLogin({github, env, api, nowSeconds: Math.floor(Date.now() / 1000)}));
}

if (import.meta.main) console.log(await answerAsChild(process.argv.slice(2), process.env, fetchGithubApi));
