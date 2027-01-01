/**
 * How a detached engine or supervisor is started, as pure plans over facts a
 * tool gathered: a container with a restart policy for the engine under the
 * docker sandbox, else a systemd scope of its own where the host allows one,
 * else a new session. The command runs the plan and records how the engine was
 * started.
 */

import {CACHES, PLUGIN_COPY, cacheVolume, cloneUrl, repoKey} from './docker-plan';
import {NO_ENGINE_IMAGE} from './sandbox-image';

export type EngineStart = {mode: 'container'; name: string; image: string} | {mode: 'scope'; pid: number; unit: string} | {mode: 'session'; pid: number};

export interface SpawnFacts {
  platform: string;
  uid: number;
  /** The caller's `/proc/self/cgroup`; null when it cannot be read. */
  cgroup: string | null;
  lingering: boolean;
  /** Whether a throwaway user scope could be started. */
  scopeProbe: boolean;
}

export type SpawnPlan = {kind: 'scope'} | {kind: 'session'; reason: string};

/**
 * A new session stays in the caller's cgroup, so stopping the caller's scope
 * ends it. A user scope does not, but it stops with the user manager: a caller
 * outside that manager needs lingering, or the scope would end at the last
 * logout where a plain session could have lived on.
 */
export function planSpawn(f: SpawnFacts): SpawnPlan {
  if (f.platform !== 'linux') return {kind: 'session', reason: 'the host is not Linux'};
  if (!f.scopeProbe) return {kind: 'session', reason: 'systemd-run cannot start a user scope here'};
  const path = f.cgroup?.split('\n').find(line => line.startsWith('0::')) ?? '';
  if (f.lingering || path.includes(`/user@${f.uid}.service/`)) return {kind: 'scope'};
  return {kind: 'session', reason: 'lingering is off, so a user scope would stop at the last logout; `loginctl enable-linger` turns it on'};
}

/** `systemd-run --scope` replaces itself with the command, so the spawned pid is the command's. */
export function scopeArgv(name: string, argv: string[]): string[] {
  return ['systemd-run', '--user', '--scope', '--collect', '--quiet', `--unit=${name}`, '--', ...argv];
}

export interface DetachInputs {
  sandbox: string;
  dockerUp: boolean;
  origin: string;
  baseBranch: string;
  /** The config's `sandbox_engine_image`; the docker sandbox needs one to detach. */
  image: string | null;
  /** Names of variables passed to the container by name only, so no secret lands in a command line. */
  passthrough: string[];
  /** Where the docker API is reachable from a container. */
  socket?: string;
}

export type DetachPlan =
  | {kind: 'container'; name: string; image: string; args: string[]}
  | {kind: 'session'; reason: string}
  | {kind: 'refused'; reason: string};

const ENGINE_WORKDIR = '/engine';

/** The engine container's name: one per repository, so a second start finds the first. */
export function engineName(origin: string): string {
  return `forger-engine-${repoKey(origin)}`;
}

const ENGINE_SCRIPT = [
  'set -e',
  'git clone --quiet --branch "$FORGER_BASE" "$FORGER_ORIGIN" ' + ENGINE_WORKDIR,
  'cd ' + ENGINE_WORKDIR,
  'if command -v gh >/dev/null 2>&1 && [ -n "${GH_TOKEN:-}${GITHUB_TOKEN:-}" ]; then gh auth setup-git; fi',
  'exec bun "$FORGER_PLUGIN_ROOT/bin/work.ts" run --continuous',
].join('\n');

/**
 * The host sandbox detaches without a container. The docker sandbox needs a
 * reachable Docker API: without it the engine could not start a worker, so the
 * start is refused rather than quietly run on the host.
 */
export function planDetach(i: DetachInputs): DetachPlan {
  if (i.sandbox !== 'docker') {
    return {kind: 'session', reason: i.dockerUp ? 'the sandbox is host' : 'the sandbox is host and Docker is not reachable'};
  }
  if (!i.dockerUp) return {kind: 'refused', reason: 'the sandbox is docker but the Docker API is not reachable, so no worker could start; start Docker or set the sandbox to host'};
  if (!i.image) return {kind: 'refused', reason: NO_ENGINE_IMAGE};
  if (i.origin.trim() === '') return {kind: 'refused', reason: 'the repository has no origin remote for the engine container to clone'};
  const name = engineName(i.origin);
  const socket = i.socket ?? '/var/run/docker.sock';
  const literal = [`FORGER_BASE=${i.baseBranch}`, `FORGER_ORIGIN=${cloneUrl(i.origin)}`, ...CACHES.map(c => `${c.env}=${c.path}`)];
  const args = [
    'create',
    '--name',
    name,
    '--restart',
    'unless-stopped',
    '--security-opt',
    'no-new-privileges',
    '--mount',
    `type=bind,source=${socket},target=/var/run/docker.sock`,
    ...CACHES.flatMap(c => ['--mount', `type=volume,source=${cacheVolume(repoKey(i.origin), c.name)},target=${c.path}`]),
    ...[...i.passthrough, ...literal, `FORGER_PLUGIN_ROOT=${PLUGIN_COPY}`, 'FORGER_ENGINE_FIXED=1'].flatMap(v => ['-e', v]),
    '-w',
    ENGINE_WORKDIR,
    i.image,
    'sh',
    '-c',
    ENGINE_SCRIPT,
    'forger-engine',
  ];
  return {kind: 'container', name, image: i.image, args};
}

export function parseEngineStart(text: string | null): EngineStart | null {
  if (text === null) return null;
  try {
    const v = JSON.parse(text) as Partial<{mode: string; name: string; image: string; pid: number; unit: string}>;
    if (v.mode === 'container' && typeof v.name === 'string' && typeof v.image === 'string') return {mode: 'container', name: v.name, image: v.image};
    if (v.mode === 'scope' && typeof v.pid === 'number' && typeof v.unit === 'string') return {mode: 'scope', pid: v.pid, unit: v.unit};
    if (v.mode === 'session' && typeof v.pid === 'number') return {mode: 'session', pid: v.pid};
  } catch {
    // An unreadable record means the start is not known.
  }
  return null;
}

export function describeStart(s: EngineStart | null): string {
  if (!s) return 'not started with --detach';
  if (s.mode === 'container') return `detached in container ${s.name} (restarts unless stopped)`;
  return s.mode === 'scope' ? `detached in its own systemd scope ${s.unit}, pid ${s.pid}` : `detached in its own session, pid ${s.pid}`;
}
