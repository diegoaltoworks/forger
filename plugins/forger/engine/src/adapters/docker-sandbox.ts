/**
 * The `docker` sandbox: one container per worker, started from the repository's
 * image. The container clones origin at the base branch and pushes the ticket
 * branch; nothing of the host is mounted. The host keeps the git worktree
 * only as the engine's anchor for the ticket, and never shares it. Outcomes
 * come back through the tracker and git. The engine reads a file of the
 * container only when the run names it in `returns`, as data and up to a limit.
 */

import {spawnSync} from 'child_process';
import {join} from 'path';

import type {CommitAuthor} from '../config';
import type {CapturingRunner, ReturnedFile, ReturnRequest, Sandbox, SupervisedResult} from '../ports';
import {ticketBranch, worktreeWorkspace} from '../loop';
import type {CredentialPlan} from './credentials';
import {appAuthor, fetchGithubApi, githubToken, type GithubApi} from './github-token';
import {CREDENTIAL_VARIABLES, DEFAULT_LIMITS, containerName, limitMarker, type ContainerLimits, repoKey, readCopiedFile, runArgs, runEnv, PLUGIN_COPY, TAR_OVERHEAD, WORKDIR} from './docker-plan';
import {resolveSandboxImage} from './sandbox-image';
import {runSupervised} from './supervise';

export interface DockerSandboxOptions {
  projectRoot: string;
  pluginRoot: string;
  baseBranch: string;
  /** The image the config names, used when the repository's devcontainer names none. */
  image?: string | null;
  /** Names of the variables passed to the container; the harnesses' credentials by default. */
  passthrough?: string[];
  nonce?: (() => string) | undefined;
  /** Which model variables and which GitHub token source a run gets; without it the harnesses' variables pass as set. */
  credentials?: CredentialPlan | undefined;
  limits?: ContainerLimits | undefined;
  /** The project's extra variables for a worker, from `worker.env`. */
  workerEnv?: string[];
  /** The author of a run's commits, from `worker.author`; a GitHub App's own account wins. */
  author?: CommitAuthor | undefined;
  /** Receives each token minted for a run, so the wrapper that redacts output knows it. */
  secrets?: Set<string>;
  env?: Record<string, string | undefined> | undefined;
  api?: GithubApi;
  now?: () => number;
}

/**
 * A warning when the token a worker would receive is read from the engine's own environment: that is
 * the owner's token, with every right the owner has. Null when the token is minted for the run or unset.
 */
export function ownerTokenWarning(github: {source: 'env' | 'app'; variable: string}, env: Record<string, string | undefined>): string | null {
  if (github.source !== 'env' || !env[github.variable]) return null;
  return `${github.variable} is passed into the container and is the token from this environment, with all the rights of its owner: give the worker a narrower one, a fine-grained token limited to this repository, or set credentials.github.source to "app" in .forger/workloop.config.json`;
}

function quote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

const COPY_TIMEOUT_MS = 60_000;

/** Reads one named file of a container, stopped or not. The client is ended as soon as it sends more than the limit allows. */
function copyOut(container: string, {path, maxBytes}: ReturnRequest): ReturnedFile {
  const done = spawnSync('docker', ['cp', `${container}:${path}`, '-'], {env: process.env, maxBuffer: maxBytes + TAR_OVERHEAD, timeout: COPY_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe']});
  const code = (done.error as {code?: string} | undefined)?.code;
  if (code === 'ENOBUFS') return {error: `it is over the limit of ${maxBytes} bytes`};
  if (done.status !== 0) return {error: done.stderr?.toString('utf-8').trim() || `docker cp failed (${code ?? done.signal ?? done.status})`};
  return readCopiedFile(done.stdout, maxBytes);
}

export function dockerSandbox(git: CapturingRunner, options: DockerSandboxOptions): Sandbox {
  const {projectRoot, pluginRoot, baseBranch} = options;
  const workspace = worktreeWorkspace(git);
  const hostEnv = options.env ?? process.env;
  const plan = options.credentials;
  const passthrough = options.passthrough ?? [...(plan ? [...plan.variables, 'GH_TOKEN'] : CREDENTIAL_VARIABLES), ...(options.workerEnv ?? [])].filter(v => hostEnv[v] !== undefined || v === 'GH_TOKEN');
  const nonce = options.nonce ?? (() => Math.random().toString(36).slice(2, 8));
  let origin: string | null = null;
  let prepared: {image: string} | {error: string} | null = null;

  const originUrl = (): string => (origin ??= git('git remote get-url origin').stdout);

  function ensureImage(): {image: string} | {error: string} {
    if (prepared) return prepared;
    const url = originUrl();
    if (url === '') return (prepared = {error: 'the repository has no origin remote for the container to clone'});
    return (prepared = resolveSandboxImage(git, projectRoot, options.image, url));
  }

  return {
    id: 'docker',
    pluginRoot: PLUGIN_COPY,
    inside: {root: WORKDIR, files: `${WORKDIR}/.git`},
    prepare(request) {
      const image = ensureImage();
      if ('error' in image) return {ok: false, ticket: request.ticket, error: image.error};
      return workspace.prepare(request);
    },
    cleanup: workspace.cleanup,
    start(spec) {
      const own = new AbortController();
      const abort = spec.abort ? AbortSignal.any([spec.abort, own.signal]) : own.signal;
      const image = ensureImage();
      if ('error' in image) {
        const failed: SupervisedResult = {exitCode: 1, signal: null, output: image.error, timedOut: false};
        return {result: Promise.resolve(failed), end: () => own.abort()};
      }
      const url = originUrl();
      if (plan?.error) {
        const failed: SupervisedResult = {exitCode: 1, signal: null, output: plan.error, timedOut: false};
        return {result: Promise.resolve(failed), end: () => own.abort()};
      }
      const head = git(`git -C ${quote(spec.cwd)} rev-parse --abbrev-ref HEAD`).stdout;
      const ticketFromPath = spec.cwd.split('/').pop() ?? 'worker';
      const branch = head !== '' && head !== 'HEAD' ? head : ticketBranch(ticketFromPath);
      const name = containerName(ticketFromPath, nonce());
      const input = {name, image: image.image, repoKey: repoKey(url), origin: url, baseBranch, branch, command: spec.command, args: spec.args, passthrough, ref: spec.ref, readOnly: spec.readOnly, returns: spec.returns?.map(r => r.path), limits: options.limits ?? DEFAULT_LIMITS};
      const remove = () => void git(`docker rm -f ${quote(name)}`);
      const limits = options.limits ?? DEFAULT_LIMITS;
      // The docker client's own end does not always stop the container; stop it, then remove it, and say so.
      const settle = (done: SupervisedResult): SupervisedResult => {
        const notes: string[] = [];
        if (done.timedOut) {
          const stopped = git(`docker stop -t 0 ${quote(name)}`);
          notes.push(stopped.exitCode === 0 ? `forger: stopped container ${name} after the ${Math.round(spec.graceMs / 1000)}s grace period` : `forger: container ${name} was already gone when the grace period ended`);
        } else if (done.exitCode !== 0) {
          const killed = git(`docker inspect -f '{{.State.OOMKilled}}' ${quote(name)}`);
          if (killed.exitCode === 0 && killed.stdout.trim() === 'true') notes.push(limitMarker('memory', limits.memory));
        }
        const returned = spec.returns && Object.fromEntries(spec.returns.map(r => [r.path, copyOut(name, r)]));
        const removed = git(`docker rm -f ${quote(name)}`);
        if (done.timedOut) notes.push(removed.exitCode === 0 ? `forger: removed container ${name}` : `forger: container ${name} could not be removed: ${removed.stderr}`);
        return {...done, ...(notes.length > 0 ? {output: `${done.output}\n${notes.join('\n')}\n`} : {}), ...(returned ? {returned} : {})};
      };
      const run = async (): Promise<SupervisedResult> => {
        let extra = spec.env;
        let token: string | null = null;
        let author = options.author;
        if (plan) {
          const api = options.api ?? fetchGithubApi;
          const minted = await githubToken({github: plan.github, env: hostEnv, origin: url, api, nowSeconds: Math.floor((options.now ?? Date.now)() / 1000), readOnly: spec.readOnly});
          if (!minted.ok) return {exitCode: 1, signal: null, output: minted.error, timedOut: false};
          token = minted.token;
          if (token) {
            options.secrets?.add(token);
            extra = {...spec.env, GH_TOKEN: token};
            if (minted.appSlug) author = await appAuthor(api, minted.appSlug, token);
          }
        }
        // The host's own write token must not reach a read-only run through the inherited environment.
        if (spec.readOnly) extra = {...extra, GH_TOKEN: token ?? '', GITHUB_TOKEN: token ?? ''};
        // The container is created, given the engine's own plugin directory, then started: the image carries no forger.
        const created = await runSupervised({...spec, command: 'docker', args: runArgs(input), env: runEnv({...input, author}, extra), input: '', abort});
        if (created.exitCode !== 0) return {...created, output: `docker create failed: ${created.output}`};
        const copied = git(`docker cp ${quote(join(pluginRoot, '.'))} ${quote(`${name}:${PLUGIN_COPY}`)}`);
        if (copied.exitCode !== 0) return {exitCode: 1, signal: null, output: `copying the plugin into the container failed: ${copied.stderr || copied.stdout}`, timedOut: false};
        return runSupervised({...spec, command: 'docker', args: ['start', '-a', '-i', name], abort});
      };
      const result = run().then(settle, e => {
        remove();
        throw e;
      });
      return {
        result,
        end: () => {
          own.abort();
          remove();
        },
      };
    },
  };
}
