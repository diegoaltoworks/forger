/**
 * The pure half of the `docker` sandbox: which image a repository runs in and
 * the arguments of the one `docker run` per worker. Nothing here touches
 * docker, the disk or the environment.
 */

import {DEFAULT_AUTHOR, type CommitAuthor} from '../config';
import type {ReturnedFile} from '../ports';

export type ImagePlan =
  | {kind: 'image'; image: string}
  | {kind: 'build'; tag: string; dockerfile: string; context: string}
  | {kind: 'none'};

export interface DevcontainerFile {
  /** The folder holding the file, relative to the repository root ('' for `.devcontainer.json`). */
  dir: string;
  text: string;
}

/** Strips JSONC comments and trailing commas; string contents are left alone. */
export function parseJsonc(text: string): unknown {
  const bare = text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, m => (m.startsWith('"') ? m : ''));
  const noTrailing = bare.replace(/"(?:\\.|[^"\\])*"|,(\s*[}\]])/g, (m, tail?: string) => (m.startsWith('"') ? m : (tail ?? '')));
  return JSON.parse(noTrailing);
}

function joinPath(dir: string, rel: string): string {
  const parts = `${dir}/${rel}`.split('/').filter(p => p !== '' && p !== '.');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/') || '.';
}

/**
 * The repository's own image when `.devcontainer/` describes one (an `image`, or
 * a `build` with a Dockerfile), else the image the config names, else none:
 * forger ships no image.
 */
export function imagePlan(devcontainer: DevcontainerFile | null, dockerfileInDevcontainerDir: boolean, configured: string | null, ownTag: string): ImagePlan {
  if (devcontainer) {
    try {
      const parsed = parseJsonc(devcontainer.text) as {image?: unknown; build?: {dockerfile?: unknown; context?: unknown}; dockerFile?: unknown; context?: unknown};
      if (typeof parsed.image === 'string' && parsed.image !== '') return {kind: 'image', image: parsed.image};
      const dockerfile = parsed.build?.dockerfile ?? parsed.dockerFile;
      const context = parsed.build?.context ?? parsed.context;
      if (typeof dockerfile === 'string') {
        return {kind: 'build', tag: ownTag, dockerfile: joinPath(devcontainer.dir, dockerfile), context: joinPath(devcontainer.dir, typeof context === 'string' ? context : '.')};
      }
    } catch {
      // An unreadable file falls through to the Dockerfile beside it, then to the configured image.
    }
  }
  if (dockerfileInDevcontainerDir) return {kind: 'build', tag: ownTag, dockerfile: '.devcontainer/Dockerfile', context: '.devcontainer'};
  if (configured) return {kind: 'image', image: configured};
  return {kind: 'none'};
}

/** An ssh remote has no key in the container, so it is cloned over https. */
export function cloneUrl(origin: string): string {
  const scp = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/.exec(origin.trim());
  return scp ? `https://${scp[1]}/${scp[2]}` : origin.trim();
}

/** Variables the container receives by name only, so no secret lands in a command line. */
export const CREDENTIAL_VARIABLES = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'];

/**
 * Variables whose values are never recorded. Beyond the credentials a worker receives, these are the
 * tracker's token and the GitHub App's private key, which the engine holds and a worker never gets.
 */
export const REDACTED_VARIABLES = [...CREDENTIAL_VARIABLES, 'JIRA_API_TOKEN', 'FORGER_APP_PRIVATE_KEY'];

/**
 * What any process on the host needs to run: the path, the home, the locale, temp, proxies and the
 * places the harnesses and gh keep their own sign-in. A worker on the host receives these, the
 * credentials above and its own forger variables; nothing else of the engine's environment passes.
 */
export const HOST_VARIABLES = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'COLORTERM', 'TZ',
  'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES',
  'TMPDIR', 'TMP', 'TEMP',
  'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME',
  'SSH_AUTH_SOCK', 'GIT_SSH_COMMAND', 'DBUS_SESSION_BUS_ADDRESS', 'GH_CONFIG_DIR', 'GH_HOST', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'BUN_INSTALL',
];

/** Variables that say who a worker is and where forger lives; the prefix minus the engine's own credentials. */
export const FORGER_PREFIX = 'FORGER_';

export const CACHES = [
  {name: 'bun', path: '/cache/bun', env: 'BUN_INSTALL_CACHE_DIR'},
  {name: 'uv', path: '/cache/uv', env: 'UV_CACHE_DIR'},
  {name: 'npm', path: '/cache/npm', env: 'npm_config_cache'},
];

/** The clone in a container. */
export const WORKDIR = '/work';

/** A read-only run (the verifier) has volumes of its own, so nothing a worker leaves in a cache is installed by the verifier. */
export function cacheVolume(repoKey: string, name: string, readOnly = false): string {
  return `forger-cache-${repoKey}${readOnly ? '-ro' : ''}-${name}`;
}

/** A short, docker-safe key for one repository, from its origin url. */
export function repoKey(origin: string): string {
  const slug = cloneUrl(origin).replace(/^https?:\/\//, '').replace(/\.git$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug.slice(-48) || 'repo';
}

export interface ContainerLimits {
  memory: string;
  cpus: number;
  pids: number;
  tmp: string;
}

export const DEFAULT_LIMITS: ContainerLimits = {memory: '4g', cpus: 2, pids: 512, tmp: '1g'};

/** The `docker create` flags for the limits. Swap is capped with memory, so the memory limit is a real one. */
function limitArgs(l: ContainerLimits): string[] {
  return ['--memory', l.memory, '--memory-swap', l.memory, '--cpus', String(l.cpus), '--pids-limit', String(l.pids), '--tmpfs', `/tmp:rw,size=${l.tmp}`];
}

export interface RunInput {
  name: string;
  image: string;
  repoKey: string;
  origin: string;
  baseBranch: string;
  branch: string;
  command: string;
  args: string[];
  /** Names of variables to pass through from the process that starts docker. */
  passthrough: string[];
  /** A ref of origin to check out detached, instead of the ticket branch. */
  ref?: string | undefined;
  readOnly?: boolean | undefined;
  /** Files the container makes empty before the command starts, so one that is missing at the end was lost and not merely unused. */
  returns?: string[] | undefined;
  limits?: ContainerLimits | undefined;
  /** The author of the commits the run makes. */
  author?: CommitAuthor | undefined;
}

/**
 * Git's settings before the first git command that needs them. The helper holds the name of the variable, never
 * its value, and answers for the host of origin alone, so a submodule elsewhere is not sent the token. The empty
 * helper first drops any the image set for that host.
 */
export const GIT_SETUP = [
  'if [ -n "${GH_TOKEN:-}${GITHUB_TOKEN:-}" ]; then case "$FORGER_ORIGIN" in https://*)',
  '  host="${FORGER_ORIGIN#https://}"; host="${host%%/*}"; host="${host##*@}"',
  '  git config --global --replace-all "credential.https://$host.helper" ""',
  `  git config --global --add "credential.https://$host.helper" '!f() { if [ "$1" = get ]; then printf "username=x-access-token\\npassword=%s\\n" "\${GH_TOKEN:-$GITHUB_TOKEN}"; fi; }; f';;`,
  'esac; fi',
  'git config --global user.name "$FORGER_AUTHOR_NAME"',
  'git config --global user.email "$FORGER_AUTHOR_EMAIL"',
].join('\n');

const SCRIPT = [
  'set -e',
  GIT_SETUP,
  'git clone --quiet --branch "$FORGER_BASE" "$FORGER_ORIGIN" ' + WORKDIR,
  'cd ' + WORKDIR,
  'if [ -n "${FORGER_REF:-}" ]; then git fetch --quiet origin "$FORGER_REF" && git checkout -q --detach FETCH_HEAD;',
  'else git checkout -q -B "$FORGER_BRANCH" "origin/$FORGER_BRANCH" 2>/dev/null || git checkout -q -B "$FORGER_BRANCH"; fi',
  'for f in ${FORGER_RETURNS:-}; do : > "$f"; done',
  'exec "$@"',
].join('\n');

/** Where the engine's own plugin directory is copied to in a container. */
export const PLUGIN_COPY = '/opt/forger';

/** What a container may do and where it runs: the same for a worker and for `check sandbox`, so a check that passes is true of a run. */
export function containerFlags(input: Pick<RunInput, 'repoKey' | 'readOnly' | 'limits'>): string[] {
  return [
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    ...limitArgs(input.limits ?? DEFAULT_LIMITS),
    '-w',
    WORKDIR,
    ...CACHES.flatMap(c => ['--mount', `type=volume,source=${cacheVolume(input.repoKey, c.name, input.readOnly)},target=${c.path}`]),
  ];
}

/** The `docker create` arguments: the image, the limits, the clone, the caches, and no mount of the host. The plugin is copied in before the start. */
export function runArgs(input: RunInput): string[] {
  const env = [...new Set([...input.passthrough, 'FORGER_BASE', 'FORGER_ORIGIN', 'FORGER_BRANCH', 'FORGER_AUTHOR_NAME', 'FORGER_AUTHOR_EMAIL', ...(input.ref ? ['FORGER_REF'] : []), ...(input.returns?.length ? ['FORGER_RETURNS'] : []), ...CACHES.map(c => c.env)])];
  return [
    'create',
    '-i',
    '--name',
    input.name,
    ...containerFlags(input),
    ...env.flatMap(v => ['-e', v]),
    '-e',
    `FORGER_PLUGIN_ROOT=${PLUGIN_COPY}`,
    '-e',
    'FORGER_ENGINE_FIXED=1',
    input.image,
    'sh',
    '-c',
    SCRIPT,
    'forger-worker',
    input.command,
    ...input.args,
  ];
}

/** The environment the docker client is started with, so `-e NAME` has a value to pass on. */
export function runEnv(input: Pick<RunInput, 'origin' | 'baseBranch' | 'branch' | 'ref' | 'returns' | 'author'>, extra: Record<string, string> | undefined): Record<string, string> {
  return {
    ...(extra ?? {}),
    FORGER_BASE: input.baseBranch,
    FORGER_ORIGIN: cloneUrl(input.origin),
    FORGER_BRANCH: input.branch,
    FORGER_AUTHOR_NAME: (input.author ?? DEFAULT_AUTHOR).name,
    FORGER_AUTHOR_EMAIL: (input.author ?? DEFAULT_AUTHOR).email,
    ...(input.ref ? {FORGER_REF: input.ref} : {}),
    ...(input.returns?.length ? {FORGER_RETURNS: input.returns.join(' ')} : {}),
    ...Object.fromEntries(CACHES.map(c => [c.env, c.path])),
  };
}

export function containerName(ticket: string, nonce: string): string {
  return `forger-${ticket.replace(/[^A-Za-z0-9_.-]/g, '-')}-${nonce}`;
}

const TAR_BLOCK = 512;

/** Room for the headers, the padding and the end of an archive of one file. */
export const TAR_OVERHEAD = 16 * 1024;

/**
 * The one file in the archive `docker cp` writes to its output, read as data: nothing is unpacked to disk.
 * A link, a folder and a file over the limit are refused, whatever a container put at the path.
 */
export function readCopiedFile(archive: Buffer, maxBytes: number): ReturnedFile {
  for (let at = 0; at + TAR_BLOCK <= archive.length; ) {
    const header = archive.subarray(at, at + TAR_BLOCK);
    const size = parseInt(header.toString('latin1', 124, 136).replace(/\0.*$/, '').trim(), 8);
    const type = header.toString('latin1', 156, 157);
    if (Number.isNaN(size)) break;
    const start = at + TAR_BLOCK;
    // Extended headers come before the entry they describe.
    if (type === 'x' || type === 'g') {
      at = start + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
      continue;
    }
    if (type !== '0' && type !== '\0') return {error: 'it is not a regular file'};
    if (size > maxBytes) return {error: `it is over the limit of ${maxBytes} bytes`};
    if (start + size > archive.length) break;
    return {text: archive.toString('utf-8', start, start + size)};
  }
  return {error: 'docker cp gave no readable archive'};
}

export interface DockerCheck {
  ok: boolean;
  /** What to do, when it is not ok. */
  fix: string[];
}

/** Reads the outcome of `docker info`: reachable, or why not and the fix. */
export function dockerCheck(result: {exitCode: number; stderr: string}): DockerCheck {
  if (result.exitCode === 0) return {ok: true, fix: []};
  const err = result.stderr.toLowerCase();
  if (err.includes('permission denied')) {
    return {ok: false, fix: ['the Docker API socket refused this user: add the user to the docker group and sign in again, or run Docker in rootless mode']};
  }
  if (err.includes('command not found') || err.includes('not found') || (err.includes('no such file') && !err.includes('socket'))) {
    return {ok: false, fix: ['install Docker, or Podman with its Docker-compatible API, and put `docker` on the PATH']};
  }
  return {
    ok: false,
    fix: [
      'the Docker API is not reachable: start the Docker daemon',
      'on a rootless install, run `systemctl --user start docker` and point the client at its socket with `export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/docker.sock`',
    ],
  };
}

/** The marker line the infrastructure classifier reads when a container hit a limit. */
export function limitMarker(limit: 'memory', value: string): string {
  return `forger: sandbox limit exceeded (${limit} ${value}): the container was killed for it`;
}
