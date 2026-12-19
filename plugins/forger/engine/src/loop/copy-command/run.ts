/**
 * Runs a command of a pull request's copy: its setup, its gates. The command is
 * the pull request's own code, so it goes through the sandbox the workers use;
 * with a container sandbox it runs in a container that holds none of the
 * engine's credentials, never on the engine's host.
 */

import type {CommandRunner, Sandbox} from '../../ports';
import {quote} from '../worktree';

interface CopyCommandResult {
  ok: boolean;
  output: string;
}

/** Runs `command` in the copy at `dir`. */
export type CopyCommand = (command: string, dir: string) => Promise<CopyCommandResult>;

/** Through the engine's own runner, in the copy on the host. */
export function hostCopyCommand(run: CommandRunner): CopyCommand {
  return async (command, dir) => {
    try {
      return {ok: true, output: run(`cd ${quote(dir)} && ${command}`)};
    } catch (e) {
      return {ok: false, output: (e as Error).message};
    }
  };
}

export interface SandboxCopyOptions {
  /** The ref of origin the copy is, which a sandbox that leaves the host checks out itself; absent for a worker's worktree. */
  ref?: string | undefined;
  /** False for a command that writes to its folder, such as an install in a worker's worktree; true when absent. */
  readOnly?: boolean | undefined;
  timeoutMs: number;
  graceMs: number;
}

/** Through the sandbox port, read-only unless asked otherwise, at the pull request's ref when one is given. */
export function sandboxCopyCommand(sandbox: Pick<Sandbox, 'start'>, options: SandboxCopyOptions): CopyCommand {
  return async (command, dir) => {
    const done = await sandbox.start({command: 'sh', args: ['-c', command], cwd: dir, input: '', timeoutMs: options.timeoutMs, graceMs: options.graceMs, readOnly: options.readOnly ?? true, ...(options.ref === undefined ? {} : {ref: options.ref})}).result;
    const ok = done.exitCode === 0 && !done.timedOut;
    return {ok, output: ok ? done.output : `Command failed: ${command}${done.timedOut ? ' (timed out)' : ''}\n${done.output}`};
  };
}
