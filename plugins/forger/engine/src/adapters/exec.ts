/**
 * The real command runners: a shell command in a working directory, through
 * execSync. One swallows failures to empty output; the other keeps stdout,
 * stderr and the exit code so a caller can tell a failure from an empty answer.
 * A git call that talks to a remote runs under a time limit in both.
 */

import {execFileSync, execSync, type ExecSyncOptionsWithStringEncoding} from 'child_process';

import {DEFAULT_CONFIG} from '../config';
import {withoutQuietTestEnv} from '../loop/worker-env';
import {TIMED_OUT_EXIT, isNetworkGit, type CapturingRunner, type CommandResult, type CommandRunner, type NotifyRunner, type ProbeRunner} from '../ports';

export interface NetworkGitLimit {
  limitSeconds: number;
  log: (message: string) => void;
}

/** Where a network git command's timeout is said when the project has set no other place. */
export function logNetworkGit(message: string): void {
  console.error(message);
}

let networkGit: NetworkGitLimit = {limitSeconds: DEFAULT_CONFIG.limits.networkGitTimeoutSeconds, log: logNetworkGit};

/** Set for the whole process, so that no runner built anywhere is left without the project's limit. */
export function configureNetworkGit(next: NetworkGitLimit): void {
  networkGit = next;
}

/**
 * execSync's own timeout ends only the shell: git's transport helper lives on,
 * holds the pipes and keeps the caller waiting. This child starts the command as
 * a process group and ends the group, with SIGTERM first so git removes its lock
 * files.
 */
const LIMITER = `
const {spawn} = require('child_process');
const [ms, cwd, command] = process.argv.slice(1);
const child = spawn(command, {cwd, shell: true, detached: true, stdio: 'inherit'});
let late = false;
const signal = name => { try { process.kill(-child.pid, name); } catch {} };
const end = code => { signal('SIGKILL'); process.exit(code); };
process.on('SIGINT', () => end(130));
process.on('SIGTERM', () => end(143));
setTimeout(() => { late = true; signal('SIGTERM'); setTimeout(() => end(${TIMED_OUT_EXIT}), 2000); }, Number(ms));
child.on('error', () => process.exit(1));
child.on('exit', code => late ? end(${TIMED_OUT_EXIT}) : process.exit(code ?? 1));
`;

/** execSync, except that a network git command has a time limit and is tried once more when it passes it. */
function exec(cmd: string, given: ExecSyncOptionsWithStringEncoding & {cwd: string}, limit: NetworkGitLimit): string {
  const options = {...given, env: withoutQuietTestEnv(given.env ?? process.env)};
  if (!isNetworkGit(cmd)) return execSync(cmd, options);
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    try {
      // Run from `/`: bun would load a .env or bunfig.toml of the checkout it starts in.
      return execFileSync(process.execPath, ['-e', LIMITER, String(limit.limitSeconds * 1000), options.cwd, cmd], {...options, cwd: '/'});
    } catch (e) {
      if ((e as {status?: number | null}).status !== TIMED_OUT_EXIT) throw e;
      const ran = ((Date.now() - started) / 1000).toFixed(1);
      limit.log(`Timed out: \`${cmd}\` ran ${ran}s, past the limit of ${limit.limitSeconds}s, and was ended${attempt === 1 ? '; trying once more' : ''}`);
      if (attempt === 2) throw e;
    }
  }
}

/** A CommandRunner backed by real git in the given working directory. */
export function execRunner(cwd: string, limit?: NetworkGitLimit): CommandRunner {
  return (cmd: string): string => {
    try {
      return exec(cmd, {cwd, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024}, limit ?? networkGit).trim();
    } catch {
      return '';
    }
  };
}

export function execCapture(cwd: string, env?: Record<string, string>, limit?: NetworkGitLimit): CapturingRunner {
  return (cmd: string): CommandResult => {
    const used = limit ?? networkGit;
    try {
      const stdout = exec(cmd, {
        cwd,
        env: env ? {...process.env, ...env} : process.env,
        encoding: 'utf-8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }, used);
      return {stdout: stdout.trim(), stderr: '', exitCode: 0};
    } catch (e) {
      const err = e as {stdout?: string | Buffer; stderr?: string | Buffer; status?: number | null};
      const timedOut = err.status === TIMED_OUT_EXIT && isNetworkGit(cmd);
      return {
        stdout: String(err.stdout ?? '').trim(),
        stderr: timedOut ? `timed out after ${used.limitSeconds}s` : String(err.stderr ?? '').trim(),
        exitCode: typeof err.status === 'number' ? err.status : 1,
      };
    }
  };
}

/** Probes run on the host with the run's time limit; the command is ended when it passes. */
export const execProbe: ProbeRunner = (command, cwd, timeoutMs) => {
  try {
    const stdout = execSync(command, {cwd, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs, killSignal: 'SIGKILL'});
    return {stdout: stdout.trim(), stderr: '', exitCode: 0};
  } catch (e) {
    const err = e as {stdout?: string | Buffer; stderr?: string | Buffer; status?: number | null; code?: string};
    const timedOut = err.code === 'ETIMEDOUT';
    return {
      stdout: String(err.stdout ?? '').trim(),
      stderr: timedOut ? `timed out after ${Math.round(timeoutMs / 1000)}s` : String(err.stderr ?? '').trim(),
      exitCode: timedOut ? TIMED_OUT_EXIT : typeof err.status === 'number' ? err.status : 1,
    };
  }
};

const NOTIFY_LIMIT_MS = 60_000;

/** The command's whole process group is ended at the limit, so a hung one cannot hold the supervisor. */
export const execNotify: NotifyRunner = (command, cwd, input) => {
  try {
    execFileSync(process.execPath, ['-e', LIMITER, String(NOTIFY_LIMIT_MS), cwd, command], {cwd: '/', input, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe']});
    return {stdout: '', stderr: '', exitCode: 0};
  } catch (e) {
    const err = e as {stderr?: string | Buffer; status?: number | null; message: string};
    // A command that exits without reading all of its input raises EPIPE with a status of 0.
    if (err.status === 0) return {stdout: '', stderr: '', exitCode: 0};
    return {stdout: '', stderr: String(err.stderr ?? '').trim() || err.message, exitCode: typeof err.status === 'number' ? err.status : 1};
  }
};
