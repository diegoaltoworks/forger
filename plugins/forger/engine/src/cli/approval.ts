import {join} from 'path';

import {appendEvent, terminalEvent} from '../loop';
import {APPROVAL_ROLES, approvalFor, type ApprovalRole} from '../supervisor';
import type {Command, CommandContext} from './command';

export const approval: Command = {
  name: 'approval',
  needs: 'none',
  flags: ['as'],
  help: `  approval ACTION [--as manager|supervisor]
                   Who may do ACTION: alone, alone_and_report, owner or never, for the manager unless
                   --as names the supervisor (logged as an event inside a project)`,
  run(ctx) {
    const action = ctx.positionals[1] ?? '';
    const role = (ctx.values.as as string | undefined) ?? 'manager';
    if (!isRole(role)) {
      console.error(`approval: --as must be ${APPROVAL_ROLES.join(' or ')}; got "${role}"`);
      process.exitCode = 1;
      return;
    }
    const authority = approvalFor(action, role);
    record(ctx, action, role === 'manager' ? authority : `${authority} (as ${role})`);
    console.log(authority);
  },
};

function isRole(value: string): value is ApprovalRole {
  return (APPROVAL_ROLES as readonly string[]).includes(value);
}

/** Best effort: the answer must still come out away from a project, where there is no log. */
function record(ctx: CommandContext, action: string, answer: string): void {
  try {
    appendEvent(join(ctx.projectRoot, ctx.config.paths.events), terminalEvent('approval_asked', 0, null, `${action}: ${answer}`));
  } catch {
    // No project, no event file.
  }
}
