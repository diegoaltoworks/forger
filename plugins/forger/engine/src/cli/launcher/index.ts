import {homedir} from 'os';
import {join, resolve} from 'path';

import type {Command, CommandContext} from '../command';
import {inspect, onPath, pathLine, planLink, planUnlink, removeLink, writeLink} from './link';

export {launcherOnPath} from './link';
export {install, installArgs} from './install';
export {recordProject} from './projects';

function target(ctx: CommandContext): {dir: string; link: string; launcher: string} {
  const dir = resolve(ctx.values.dir ?? join(homedir(), '.local', 'bin'));
  return {dir, link: join(dir, 'forger'), launcher: join(ctx.pluginRoot, 'bin', 'forger')};
}

function refuse(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

export const link: Command = {
  name: 'link',
  needs: 'none',
  flags: ['dir', 'json'],
  help: `  link [--dir DIR] [--json]
                   Put a link named forger to the launcher in DIR (default ~/.local/bin) so forger <command> runs the engine.
                   It makes that link only, never edits a shell profile, and refuses to replace anything that is not a link to a forger launcher.
                   It says whether DIR is on PATH and prints the line to add when it is not`,
  run(ctx) {
    const {dir, link: path, launcher} = target(ctx);
    const plan = planLink(inspect(path), launcher);
    if (plan.action === 'refuse') return refuse(`Will not replace ${path}: ${plan.why}`);
    if (plan.action !== 'unchanged') writeLink(path, launcher);
    const env = ctx.deps.env ?? process.env;
    const on = onPath(dir, env.PATH);
    const line = on ? undefined : pathLine(dir);
    if (ctx.values.json) {
      console.log(JSON.stringify({action: plan.action, link: path, launcher, on_path: on, ...(line ? {add_to_profile: line} : {})}));
      return;
    }
    const said = {create: `linked ${path} -> ${launcher}`, update: `relinked ${path} -> ${launcher}`, unchanged: `unchanged: ${path} already links to ${launcher}`}[plan.action];
    console.log([said, on ? `${dir} is on PATH` : `${dir} is not on PATH; add this line to your shell profile:\n  ${line}`].join('\n'));
  },
};

export const unlink: Command = {
  name: 'unlink',
  needs: 'none',
  flags: ['dir', 'json'],
  help: `  unlink [--dir DIR] [--json]
                   Remove the forger link from DIR (default ~/.local/bin); refuses when what is there is not a link to a forger launcher`,
  run(ctx) {
    const {link: path} = target(ctx);
    const plan = planUnlink(inspect(path));
    if (plan.action === 'refuse') return refuse(`Will not remove ${path}: ${plan.why}`);
    if (plan.action === 'remove') removeLink(path);
    if (ctx.values.json) console.log(JSON.stringify({action: plan.action, link: path}));
    else console.log(plan.action === 'remove' ? `removed ${path}` : `nothing to remove: ${path} does not exist`);
  },
};
