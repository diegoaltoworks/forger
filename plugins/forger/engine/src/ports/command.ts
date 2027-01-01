/**
 * The shape every side effect that runs a command takes. The core is written
 * against these types and receives a concrete runner from the composition root,
 * so its branching logic is unit-testable with canned output.
 */

export type CommandRunner = (cmd: string) => string;

/** A command's whole result, for callers that must tell a failure from empty output. */
export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** A process that ended with no exit code, as one ended by a signal does, counts as failed. */
export function exitCodeOf(code: number | null): number {
  return code ?? 1;
}

/** Runs a probe command in a directory with a time limit; a command that outlives it comes back as exit 124. */
export type ProbeRunner = (command: string, cwd: string, timeoutMs: number) => CommandResult;

/** Runs the owner's notify command in a directory with the text on its standard input, under a time limit. */
export type NotifyRunner = (command: string, cwd: string, input: string) => CommandResult;

export type CapturingRunner = (cmd: string) => CommandResult;

/** The exit code of a command that was ended at its time limit. */
export const TIMED_OUT_EXIT = 124;

const WORD = String.raw`(?:'[^']*'|"[^"]*"|\\.|[^\s'"\\])+`;
const NETWORK_GIT = new RegExp(String.raw`^\s*git(?:\s+(?:-[Cc]\s+${WORD}|--${WORD}))*\s+(?:fetch|ls-remote|push|pull|clone)(?=\s|$)`);

/** Whether a command is a git call that talks to a remote, and so can hang on a silent connection. Pure. */
export function isNetworkGit(cmd: string): boolean {
  return NETWORK_GIT.test(cmd);
}

/** A plain runner seen as a capturing one: output is stdout, and a throw is a failure with its message as stderr. */
export function capturing(run: CommandRunner): CapturingRunner {
  return cmd => {
    try {
      return {stdout: run(cmd), stderr: '', exitCode: 0};
    } catch (e) {
      return {stdout: '', stderr: (e as Error).message, exitCode: 1};
    }
  };
}
