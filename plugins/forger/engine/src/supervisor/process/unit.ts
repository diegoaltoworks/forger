/**
 * What keeps `supervise --repos` running on a host, as text for the owner to
 * install. Nothing here reads the machine: apart from the repository paths, the
 * text leaves every path and secret to the environment file it names. Pure.
 */

const ENVIRONMENT_FILE = '.config/forger/supervisor.env';

type UnitKind = 'systemd' | 'launchd' | 'container';

export interface UnitInputs {
  repos: string[];
  /** Names the environment file must set beyond the ones every host needs. */
  variables: string[];
  platform: string;
  /** Set when a loop runs under the docker sandbox. */
  container: {image: string} | null;
}

export type UnitPlan = {ok: true; kind: UnitKind; environment_file: string; text: string} | {ok: false; reason: string};

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
const command = (root: string, repos: string[]): string => `exec bun "${root}/bin/work.ts" supervise --repos ${quote(repos.join(','))}`;
const needs = (variables: string[]): string => [...new Set(['PATH', 'FORGER_PLUGIN_ROOT', 'GH_TOKEN', ...variables])].join(', ');

function header(i: UnitInputs, file: string, install: string): string[] {
  return [
    `# ${install}`,
    `# ${file} holds the tracker token: readable by its owner only, never in a repository.`,
    `# It sets, as plain NAME=value lines: ${needs(i.variables)}.`,
  ];
}

function systemd(i: UnitInputs): string {
  // systemd expands `$` and `%` itself and reads escapes inside double quotes.
  const script = command('$FORGER_PLUGIN_ROOT', i.repos).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '$$$$').replace(/%/g, '%%');
  return [
    ...header(i, `~/${ENVIRONMENT_FILE}`, 'Save as ~/.config/systemd/user/forger-supervisor.service, then: systemctl --user enable --now forger-supervisor'),
    '[Unit]',
    'Description=forger supervisor',
    '',
    '[Service]',
    `EnvironmentFile=%h/${ENVIRONMENT_FILE}`,
    `ExecStart=/bin/sh -c "${script}"`,
    'Restart=on-failure',
    'RestartSec=30',
    '# The engines it started keep running when it is stopped or restarted.',
    'KillMode=process',
    '',
    '[Install]',
    'WantedBy=default.target',
  ].join('\n');
}

function launchd(i: UnitInputs): string {
  const script = `set -a; . "$HOME/${ENVIRONMENT_FILE}" || exit 1; set +a; ${command('$FORGER_PLUGIN_ROOT', i.repos)}`;
  const xml = script.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const notes = header(i, `~/${ENVIRONMENT_FILE}`, 'Save as ~/Library/LaunchAgents/forger.supervisor.plist, then load it with launchctl');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    ...notes.map(n => `<!-- ${n.slice(2).replace(/--/g, '- -')} -->`),
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key><string>forger.supervisor</string>',
    '  <key>ProgramArguments</key>',
    `  <array><string>/bin/sh</string><string>-c</string><string>${xml}</string></array>`,
    '  <key>RunAtLoad</key><true/>',
    '  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>',
    '  <key>AbandonProcessGroup</key><true/>',
    '</dict>',
    '</plist>',
  ].join('\n');
}

const PLUGIN_MOUNT = '/forger-plugin';

function container(i: UnitInputs, image: string): string {
  const args = [
    '--name forger-supervisor',
    '--restart unless-stopped',
    '--init',
    `--env-file "$HOME/${ENVIRONMENT_FILE}"`,
    '--mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock',
    `--mount type=bind,source="$FORGER_PLUGIN_ROOT",target=${PLUGIN_MOUNT},readonly`,
    `-e FORGER_PLUGIN_ROOT=${PLUGIN_MOUNT}`,
    '-e FORGER_ENGINE_FIXED=1',
    // git refuses a mounted repository whose owner is not the container's user.
    `-e GIT_CONFIG_COUNT=${i.repos.length}`,
    ...i.repos.flatMap((r, n) => [`-e GIT_CONFIG_KEY_${n}=safe.directory`, `-e ${quote(`GIT_CONFIG_VALUE_${n}=${r}`)}`]),
    // The same path inside as outside, so `--repos` reads the same.
    ...i.repos.map(r => `--mount ${quote(`type=bind,source=${r},target=${r}`)}`),
    quote(image),
    `sh -c ${quote(`if command -v gh >/dev/null 2>&1; then gh auth setup-git; fi; ${command(PLUGIN_MOUNT, i.repos)}`)}`,
  ];
  return [
    `# Run with FORGER_PLUGIN_ROOT set to the plugin folder of this engine.`,
    `# ~/${ENVIRONMENT_FILE} holds the tracker token: readable by its owner only, never in a repository.`,
    `# It sets, as plain NAME=value lines: ${[...new Set(['GH_TOKEN', ...i.variables])].join(', ')}.`,
    ['docker run -d', ...args].join(' \\\n  '),
  ].join('\n');
}

/** Where the host reads the definition from, relative to the home directory; null for a container, which has no file. */
export function unitFile(kind: UnitKind): string | null {
  if (kind === 'systemd') return '.config/systemd/user/forger-supervisor.service';
  if (kind === 'launchd') return 'Library/LaunchAgents/forger.supervisor.plist';
  return null;
}

export const UNIT_NAME = 'forger-supervisor';
export const LAUNCHD_LABEL = 'forger.supervisor';
export const ENVIRONMENT_FILE_PATH = ENVIRONMENT_FILE;

const PLAIN = /^[A-Za-z0-9_.\/:@%+=,-]+$/;

/** One NAME=value line that systemd's EnvironmentFile and a POSIX shell read alike; null when no such quoting exists. */
export function environmentLine(name: string, value: string): string | null {
  if (PLAIN.test(value)) return `${name}=${value}`;
  if (/['\n\r]/.test(value)) return null;
  return `${name}='${value}'`;
}

export function planUnit(i: UnitInputs): UnitPlan {
  const done = (kind: UnitKind, text: string): UnitPlan => ({ok: true, kind, environment_file: `~/${ENVIRONMENT_FILE}`, text});
  if (i.container) return done('container', container(i, i.container.image));
  if (i.platform === 'linux') return done('systemd', systemd(i));
  if (i.platform === 'darwin') return done('launchd', launchd(i));
  return {ok: false, reason: `no service definition for the platform ${i.platform}: run \`supervise --repos\` under whatever restarts a failed process there`};
}
