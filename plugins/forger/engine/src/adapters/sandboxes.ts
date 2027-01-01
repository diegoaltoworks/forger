/** The sandbox backends forger ships, by the id the config's `sandbox` key names. */

import type {CommitAuthor, WorkloopConfig} from '../config';
import type {CapturingRunner, Sandbox} from '../ports';
import {credentialPlan, type CredentialPlan} from './credentials';
import {FORGER_PREFIX, HOST_VARIABLES, REDACTED_VARIABLES, type ContainerLimits} from './docker-plan';
import {dockerSandbox} from './docker-sandbox';
import {findHarness} from './harnesses';
import {DEFAULT_ALLOWANCE, hostSandbox} from './host-sandbox';
import type {WorkerAllowance} from './credentials';
import {NO_IMAGE, planSandboxImage} from './sandbox-image';
import {redactingSandbox} from './redacting-sandbox';

export const SANDBOX_IDS = ['host', 'docker'];

/** What a backend that leaves the host needs to know about the repository, the plugin and the credentials. */
export interface SandboxSite {
  projectRoot: string;
  pluginRoot: string;
  baseBranch: string;
  image?: string | null;
  credentials?: CredentialPlan | undefined;
  limits?: ContainerLimits | undefined;
  /** The project's extra variables for a worker, from `worker.env`. */
  workerEnv?: string[];
  /** The author of the commits a container makes, from `worker.author`. */
  author?: CommitAuthor | undefined;
}

/** The site for the configured harness and credentials. */
export function sandboxSite(config: Pick<WorkloopConfig, 'base_branch' | 'sandbox_image' | 'harness' | 'credentials' | 'sandbox_limits' | 'worker'>, projectRoot: string, pluginRoot: string): SandboxSite {
  return {projectRoot, pluginRoot, baseBranch: config.base_branch, image: config.sandbox_image, credentials: credentialPlan(config, findHarness(config.harness)), limits: config.sandbox_limits, workerEnv: config.worker.env, author: config.worker.author};
}

/**
 * What a host worker receives: the host basics, the harness's credential, the GitHub token it pushes
 * with, its forger variables and the project's `worker.env`. The GitHub App's id and key never pass.
 */
export function workerAllowance(site?: SandboxSite): WorkerAllowance {
  if (!site?.credentials) return {...DEFAULT_ALLOWANCE, names: [...DEFAULT_ALLOWANCE.names, ...(site?.workerEnv ?? [])]};
  const {github, variables} = site.credentials;
  return {
    names: [...HOST_VARIABLES, ...variables, github.variable, github.read_variable, 'GH_TOKEN', 'GITHUB_TOKEN', ...(site.workerEnv ?? [])],
    prefix: FORGER_PREFIX,
    deny: [...DEFAULT_ALLOWANCE.deny, github.app_id_variable, github.app_key_variable],
  };
}

/** A backend whose output has every credential value redacted. */
export function sandboxFor(id: string, git: CapturingRunner, site?: SandboxSite): Sandbox {
  const known = new Set<string>();
  const names = site?.credentials ? [...REDACTED_VARIABLES, ...site.credentials.variables, site.credentials.github.variable, site.credentials.github.read_variable, site.credentials.github.app_key_variable] : REDACTED_VARIABLES;
  if (id === 'host') return redactingSandbox(hostSandbox(git, workerAllowance(site)), known, names);
  if (id === 'docker') {
    if (!site) throw new Error('The docker sandbox needs the project root, the plugin root and the base branch');
    if (planSandboxImage(site.projectRoot, site.image, git('git remote get-url origin').stdout).kind === 'none') throw new Error(NO_IMAGE);
    return redactingSandbox(dockerSandbox(git, {...site, secrets: known}), known, names);
  }
  throw new Error(`Unknown sandbox "${id}"; available: ${SANDBOX_IDS.join(', ')}`);
}

