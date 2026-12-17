/**
 * The line a harness runs for the hook. A harness lets a call through on every
 * outcome of a hook command but a refusal (exit 2), so a hook that cannot run
 * (a wrong path, no `bun`, a kill) would leave the guard installed and inert.
 * The line decides on the exit status: a worker's call is refused, any other
 * session is told it is not guarded. Pure.
 */

/** The text every fail-closed line and plugin carries; the check looks for it. */
export const HOOK_LINE_MARK = 'forger hook could not run';

/** The folder the install skill puts the engine's plugin in; a session the engine did not start runs it. */
const INSTALLED_PLUGIN_FOLDER = '$HOME/.forger/engine/plugins/forger';

/** The plugin folder as a shell expands it: the engine's own when it started the session, the installed one otherwise. */
export const PLUGIN_FOLDER_REF = '${FORGER_PLUGIN_ROOT:-' + INSTALLED_PLUGIN_FOLDER + '}';

/**
 * The plugin folder a command file names the engine by: the session's own when the engine started it, the installed engine when it exists,
 * the plugin the harness enabled otherwise.
 */
export const COMMAND_PLUGIN_FOLDER_REF =
  '${FORGER_PLUGIN_ROOT:-$([ -d "' + INSTALLED_PLUGIN_FOLDER + '" ] && echo "' + INSTALLED_PLUGIN_FOLDER + '" || echo "${CLAUDE_PLUGIN_ROOT}")}';

/** The hook call a line wraps. */
const HOOK_CALL = `bun "${PLUGIN_FOLDER_REF}/bin/work.ts" hook`;

/** The hook call earlier installs wrote as the whole command; it names the bare variable, which is empty outside a worker. */
export const EARLIER_HOOK_LINE = 'bun "$FORGER_PLUGIN_ROOT/bin/work.ts" hook';

/** A reference to the plugin folder through the bare variable, with no fallback. */
export const BARE_PLUGIN_ROOT = /\$(?:\{FORGER_PLUGIN_ROOT\}|FORGER_PLUGIN_ROOT\b)\/bin\/work\.ts/;

/**
 * Wraps the hook call: 0 and 2 pass through, any other status refuses for a worker and warns for anyone else.
 * With `looked`, the warning names the folder the call looked in and the fix.
 */
export function hookCommandLine(call: string, looked?: string): string {
  const status = 'forger_status';
  const where = looked === undefined ? '' : `; it looked in ${looked}; set FORGER_PLUGIN_ROOT to the engine's plugin folder, or run setup --upgrade`;
  return [
    `${call}; ${status}=$?`,
    `case $${status} in 0|2) exit $${status};; esac`,
    `if [ "$FORGER_ROLE" = worker ]; then echo "${HOOK_LINE_MARK} (status $${status}); this call is refused" >&2; exit 2; fi`,
    `echo "${HOOK_LINE_MARK} (status $${status}); this session is not guarded${where}" >&2`,
    `exit $${status}`,
  ].join('; ');
}

/** The line `setup` writes: the hook call through the fallback folder, failing closed. */
export const HOOK_LINE = hookCommandLine(HOOK_CALL, PLUGIN_FOLDER_REF);

/** Whether a command is a line an earlier setup wrote with the bare variable, plain or failing closed; any other line is not ours to rewrite. */
export function isBareHookLine(command: unknown): boolean {
  return command === EARLIER_HOOK_LINE || command === hookCommandLine(EARLIER_HOOK_LINE);
}

/** Whether a command already carries the fail-closed decision. */
export function failsClosed(command: string): boolean {
  return command.includes(HOOK_LINE_MARK);
}

/** The command to write for `command`: itself when it already fails closed, the wrapped call otherwise. */
export function closedHookLine(command: string): string {
  return failsClosed(command) ? command : hookCommandLine(command);
}
