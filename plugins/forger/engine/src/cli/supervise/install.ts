import {chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {homedir, userInfo} from 'os';
import {dirname, join, relative, resolve} from 'path';

import {ENVIRONMENT_FILE_PATH, environmentLine, LAUNCHD_LABEL, UNIT_NAME, unitFile} from '../../supervisor';
import type {CommandContext} from '../command';
import {unitPlanOf} from './unit';

type Service = NonNullable<CommandContext['deps']['service']>;

function realService(argv: string[]) {
  try {
    const out = Bun.spawnSync(argv, {stdout: 'pipe', stderr: 'pipe'});
    return {exitCode: out.exitCode, stdout: out.stdout.toString(), stderr: out.stderr.toString()};
  } catch (err) {
    return {exitCode: 127, stdout: '', stderr: (err as Error).message};
  }
}

const uid = (): number => process.getuid?.() ?? 0;

function fail(flag: string, reason: string): void {
  console.error(`supervise ${flag}: ${reason}`);
  process.exitCode = 1;
}


function report(ctx: CommandContext, lines: string[], data: Record<string, unknown>): void {
  console.log(ctx.values.json ? JSON.stringify(data) : lines.join('\n'));
}

/** Whether lingering is on for the user: without it a systemd user manager stops at logout and starts no unit at boot. */
function lingering(service: Service, user: string): boolean {
  const out = service(['loginctl', 'show-user', user, '--property=Linger']);
  return out.exitCode === 0 && out.stdout.trim() === 'Linger=yes';
}

function check(kind: 'systemd' | 'launchd'): string {
  return kind === 'systemd' ? `systemctl --user status ${UNIT_NAME}` : `launchctl print gui/${uid()}/${LAUNCHD_LABEL}`;
}

/** Writes the definition and the environment file, then enables it. Prints the names it wrote, never a value. */
export function installUnit(ctx: CommandContext): void {
  const found = unitPlanOf(ctx, '--install');
  if (!found) return;
  const {plan, repos, variables} = found;
  const file = plan.kind === 'systemd' || plan.kind === 'launchd' ? unitFile(plan.kind) : null;
  if (file === null || (plan.kind !== 'systemd' && plan.kind !== 'launchd')) {
    { fail('--install', 'a container is not installed as a service: run the command `supervise --unit` prints'); return; }
  }
  const home = ctx.deps.home ?? homedir();
  const service = ctx.deps.service ?? realService;
  const env = ctx.deps.env ?? process.env;
  const unitPath = join(home, file);
  const envPath = join(home, ENVIRONMENT_FILE_PATH);

  for (const repo of repos) {
    const rel = relative(resolve(repo), resolve(envPath));
    if (!rel.startsWith('..') && rel !== '') { fail('--install', `the environment file ${envPath} would sit inside the repository ${repo}`); return; }
  }
  const text = `${plan.text}\n`;
  if (existsSync(unitPath) && readFileSync(unitPath, 'utf8') !== text && !ctx.values.force) {
    { fail('--install', `${unitPath} exists and differs from what this would write; pass --force to replace it`); return; }
  }

  const wanted = [...new Set(['FORGER_PLUGIN_ROOT', 'PATH', 'GH_TOKEN', 'GIT_SSH_COMMAND', ...variables])];
  const values: Record<string, string | undefined> = {...env, FORGER_PLUGIN_ROOT: ctx.pluginRoot};
  const lines: string[] = [];
  const written: string[] = [];
  const missing: string[] = [];
  for (const name of wanted) {
    const value = values[name];
    if (value === undefined || value === '') { missing.push(name); continue; }
    const line = environmentLine(name, value);
    if (line === null) { fail('--install', `the value of ${name} cannot be written to an environment file: it holds a quote or a line break`); return; }
    lines.push(line);
    written.push(name);
  }

  mkdirSync(dirname(envPath), {recursive: true});
  writeFileSync(envPath, `${lines.join('\n')}\n`, {mode: 0o600});
  chmodSync(envPath, 0o600);
  mkdirSync(dirname(unitPath), {recursive: true});
  writeFileSync(unitPath, text);

  const steps: string[][] = plan.kind === 'systemd'
    ? [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', UNIT_NAME]]
    : [['launchctl', 'bootout', `gui/${uid()}/${LAUNCHD_LABEL}`], ['launchctl', 'bootstrap', `gui/${uid()}`, unitPath]];
  for (const argv of steps) {
    const r = service(argv);
    // bootout of an agent that is not loaded is the usual first install, not a failure.
    if (r.exitCode !== 0 && argv[1] !== 'bootout') { fail('--install', `\`${argv.join(' ')}\` failed: ${(r.stderr || r.stdout).trim() || `exit ${r.exitCode}`}`); return; }
  }

  const user = env.USER ?? userInfo().username;
  const linger = plan.kind === 'systemd' ? lingering(service, user) : null;
  const out = [
    `wrote ${unitPath}`,
    `wrote ${envPath} (mode 600) with: ${written.join(', ')}`,
    ...(missing.length ? [`not set in this environment, so not written: ${missing.join(', ')}`] : []),
    `enabled; check with: ${check(plan.kind)}`,
    ...(linger === false ? ['lingering is off, so it will not start at boot until you log in; turn it on with: loginctl enable-linger ' + user] : []),
    ...(linger === true ? ['lingering is on'] : []),
  ];
  report(ctx, out, {unit: unitPath, environment_file: envPath, written, missing, lingering: linger, check: check(plan.kind)});
}

/** Disables and removes what `--install` wrote. */
export function uninstallUnit(ctx: CommandContext): void {
  const found = unitPlanOf(ctx, '--uninstall');
  if (!found) return;
  const {plan} = found;
  if (plan.kind !== 'systemd' && plan.kind !== 'launchd') { fail('--uninstall', 'a container is not installed as a service: stop it with `docker rm -f forger-supervisor`'); return; }
  const home = ctx.deps.home ?? homedir();
  const service = ctx.deps.service ?? realService;
  const unitPath = join(home, unitFile(plan.kind)!);
  const envPath = join(home, ENVIRONMENT_FILE_PATH);
  const stop = plan.kind === 'systemd' ? ['systemctl', '--user', 'disable', '--now', UNIT_NAME] : ['launchctl', 'bootout', `gui/${uid()}/${LAUNCHD_LABEL}`];
  const r = service(stop);
  if (r.exitCode !== 0 && existsSync(unitPath)) { fail('--uninstall', `\`${stop.join(' ')}\` failed: ${(r.stderr || r.stdout).trim() || `exit ${r.exitCode}`}`); return; }
  const removed = [unitPath, envPath].filter(p => existsSync(p));
  for (const p of removed) rmSync(p, {force: true});
  if (plan.kind === 'systemd') service(['systemctl', '--user', 'daemon-reload']);
  report(ctx, removed.length ? removed.map(p => `removed ${p}`) : ['nothing was installed'], {removed});
}
