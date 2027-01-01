/**
 * OpenCode's guard is a project plugin: `.opencode/plugins/forger-guard.js`,
 * loaded at startup, whose `tool.execute.before` hook asks forger's hook
 * command about each shell and edit call and throws when it refuses, which
 * stops the call. The file is forger's own, so installing writes it whole.
 */

import {HOOK_FILES} from '../config';
import {EARLIER_HOOK_LINE, HOOK_LINE_MARK, hookCommandLine} from '../hooks';
import type {HarnessHooks} from '../ports';
import {HOOK_COMMAND} from './claude-hooks';

const OPENCODE_PLUGIN = HOOK_FILES.opencode;

/** OpenCode's tool ids and argument names, mapped to the names the hook judges. */
const TOOL_NAMES = {bash: 'Bash', edit: 'Edit', write: 'Write', patch: 'Edit', multiedit: 'MultiEdit'};

export function opencodePlugin(command: string): string {
  return `import {spawnSync} from 'child_process';

const TOOLS = ${JSON.stringify(TOOL_NAMES)};
const COMMAND = ${JSON.stringify(command)};
let warned = false;

export const ForgerGuard = async ({directory}) => ({
  'tool.execute.before': async (input, output) => {
    const name = TOOLS[input.tool];
    if (!name) return;
    const args = output.args ?? {};
    const tool_input = {...args, ...(args.filePath ? {file_path: args.filePath} : {})};
    const run = spawnSync(COMMAND, {shell: true, cwd: directory, input: JSON.stringify({tool_name: name, tool_input, cwd: directory}), encoding: 'utf-8'});
    if (run.status === 2) throw new Error((run.stderr ?? '').trim() || 'forger refused this call');
    if (run.status === 0) return;
    const why = run.error ? run.error.message : run.signal ? 'killed by ' + run.signal : 'status ' + run.status;
    if (process.env.FORGER_ROLE === 'worker') throw new Error('${HOOK_LINE_MARK} (' + why + '); this call is refused');
    if (!warned) {
      warned = true;
      console.warn('${HOOK_LINE_MARK} (' + why + '); this session is not guarded');
    }
  },
});
`;
}

export const opencodeHooks: HarnessHooks = {
  path: OPENCODE_PLUGIN,
  installed: settings => settings !== null && settings.includes('ForgerGuard') && HOOK_COMMAND.test(settings.replace(/\\"/g, '"')),
  failsClosed: settings => settings !== null && settings.includes(HOOK_LINE_MARK),
  install: (settings, command) => (opencodeHooks.installed(settings) && ![EARLIER_HOOK_LINE, hookCommandLine(EARLIER_HOOK_LINE)].some(l => (settings as string).includes(`COMMAND = ${JSON.stringify(l)}`)) ? (settings as string) : opencodePlugin(command)),
};
