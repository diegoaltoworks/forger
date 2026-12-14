/**
 * The tool calls a harness's hook payload holds, in the shape the decisions
 * judge. Claude Code and Codex send `tool_name` and `tool_input`; Copilot
 * sends `toolName` and `toolArgs` (an object or a JSON string) with lower-case
 * tool names; a Codex `apply_patch` names its files inside the patch text, so
 * it becomes one edit per file. Pure.
 */

import type {ToolCall} from './decide';

export interface HookPayload {
  tool_name?: unknown;
  tool_input?: unknown;
  toolName?: unknown;
  toolArgs?: unknown;
}

const NAMES: Record<string, string> = {bash: 'Bash', shell: 'Bash', write_bash: 'Bash', edit: 'Edit', write: 'Write', create: 'Write', multiedit: 'MultiEdit', str_replace_editor: 'Edit'};

const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm;

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      return objectOf(JSON.parse(value));
    } catch {
      return null;
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function toolCalls(payload: HookPayload): ToolCall[] {
  const rawName = payload.tool_name ?? payload.toolName;
  const input = objectOf(payload.tool_input ?? payload.toolArgs);
  if (typeof rawName !== 'string' || input === null) return [];
  if (rawName === 'apply_patch') {
    const patch = typeof input.command === 'string' ? input.command : '';
    return [...patch.matchAll(PATCH_FILE)].map(m => ({tool_name: 'Edit', tool_input: {file_path: (m[1] ?? '').trim()}}));
  }
  const name = NAMES[rawName.toLowerCase()] ?? rawName;
  if (rawName === 'write_bash') return [{tool_name: name, tool_input: {command: typeof input.input === 'string' ? input.input : ''}}];
  return [{tool_name: name, tool_input: input}];
}

/**
 * The tools the harness adapters list as read-only: they read, search, plan or
 * start a helper whose own calls reach the hook. Any other tool that is not the
 * shell or an editor can write or run something the hook does not see.
 */
const READ_ONLY_TOOLS = new Set([
  'Read',
  'Glob',
  'Grep',
  'LS',
  'WebFetch',
  'WebSearch',
  'TodoWrite',
  'TodoRead',
  'Task',
  'Agent',
  'Skill',
  'ToolSearch',
  'ListAgents',
  'SendMessage',
  'TaskCreate',
  'TaskGet',
  'TaskList',
  'TaskUpdate',
  'TaskOutput',
  'TaskStop',
  'ReportFindings',
  'AskUserQuestion',
  'EnterPlanMode',
  'ExitPlanMode',
  'NotebookRead',
  'BashOutput',
  'KillShell',
  'KillBash',
  'ScheduleWakeup',
  'CronCreate',
  'CronDelete',
  'CronList',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
  'view',
  'read',
  'read_bash',
  'stop_bash',
  'list_bash',
  'task',
  'skill',
  'ask_user',
  'store_memory',
  'update_todo',
  'fetch_copilot_cli_documentation',
  'read_agent',
  'list_agents',
  'glob',
  'grep',
  'ls',
  'read_file',
  'list_dir',
  'view_image',
  'web_search',
  'web_fetch',
  'update_plan',
  'report_intent',
  'think',
]);

/** The tool server a tool-server call (`mcp__<server>__<tool>`) belongs to, or null for any other tool. */
export function toolServer(name: string): string | null {
  return /^mcp__([A-Za-z0-9_.-]+?)__./.exec(name)?.[1] ?? null;
}

export function isReadOnlyTool(name: string): boolean {
  return READ_ONLY_TOOLS.has(name);
}
