import {execCapture} from '../adapters';
import {capturing} from '../ports';
import {homedir} from 'os';
import {join} from 'path';

import {dropGoneForgerEntries} from '../packs';

import {gcBranches, gcVerifyCheckouts, loopRootOf, mergeReports, processAlive, createWorktree, rebaseOnBase, removeWorktree, renderGc, stateDirFor, worktreesDirOf} from '../loop';
import type {Command} from './command';

function options(ticket: string | undefined, ctx: Parameters<Command['run']>[0]) {
  return {
    ticket: ticket ?? '',
    baseBranch: ctx.config.base_branch,
    stateDir: stateDirFor(ctx.projectRoot, ctx.config.paths.state, ticket ?? ''),
  };
}

function runner(ctx: Parameters<Command['run']>[0]) {
  return ctx.deps.run ? capturing(ctx.deps.run) : execCapture(ctx.projectRoot);
}

export const worktree: Command = {
  name: 'worktree',
  needs: 'config',
  flags: ['json', 'ticket', 'remove'],
  help: `  worktree --ticket ID [--remove] [--json]
                   Create the ticket's own worktree and feat/ID branch from the remote base
                   branch and print its path (--remove: remove the worktree, keep the branch);
                   the main checkout is never moved (exit 1 on failure)`,
  run(ctx) {
    const {values} = ctx;
    const o = options(values.ticket as string | undefined, ctx);
    const r = values.remove ? removeWorktree(runner(ctx), o) : createWorktree(runner(ctx), o);
    if (!r.ok) process.exitCode = 1;
    console.log(values.json ? JSON.stringify(r) : r.ok ? r.path : `worktree: ${r.error}`);
  },
};

export const rebase: Command = {
  name: 'rebase',
  needs: 'config',
  flags: ['json', 'ticket'],
  help: `  rebase --ticket ID [--json]
                   Rebase the ticket's branch on the current remote base branch, in its worktree,
                   and report clean, conflict (with the files; the rebase is left in progress there
                   to resolve) or error (exit 1 unless clean). A clean rebase that rewrote the branch
                   carries next: the git push --force-with-lease to run`,
  run(ctx) {
    const r = rebaseOnBase(runner(ctx), options(ctx.values.ticket as string | undefined, ctx));
    if (r.status !== 'clean') process.exitCode = 1;
    const text =
      r.status === 'clean'
        ? `${r.branch} is on ${r.onto}${r.next ? `\nnext: ${r.next}` : ''}`
        : r.status === 'conflict'
          ? `${r.branch} conflicts with ${r.onto}: ${r.files.join(', ')}`
          : `rebase: ${r.error}`;
    console.log(ctx.values.json ? JSON.stringify(r) : text);
  },
};

export const gc: Command = {
  name: 'gc',
  needs: 'config',
  flags: ['json'],
  help: `  gc [--json]      Remove what merged tickets and dead verifies left behind: the worktree and local branch
                   of each ticket whose pull request merged and whose branch tip is that pull request's head,
                   and each verify checkout whose verify process is not alive, and each per-folder forger entry in the
                   harness's plugin record whose folder is gone (a backup of the record is kept beside it). Prints one line per thing
                   removed and one per thing kept with why (an open pull request, commits beyond the merged
                   head, uncommitted changes, a running verify). The verify checkout part also runs on its own:
                   when \`run\` starts, and on the supervisor's tick at most once an hour`,
  run(ctx) {
    const run = ctx.run();
    const root = loopRootOf(run, ctx.projectRoot);
    const report = mergeReports(
      gcBranches(run, {root, worktreesDir: worktreesDirOf(root, ctx.config.paths.state)}),
      gcVerifyCheckouts(run, join(root, ctx.config.paths.tmp), {isAlive: processAlive})
    );
    const pluginEntries = dropGoneForgerEntries(ctx.deps.home ?? homedir());
    const entries = pluginEntries > 0 ? `removed ${pluginEntries} plugin record ${pluginEntries === 1 ? 'entry' : 'entries'} for folders that are gone` : '';
    const text = renderGc(report);
    console.log(ctx.values.json ? JSON.stringify({...report, pluginEntries, verifySweepAlsoRuns: ['run start', 'supervise tick, at most hourly']}) : entries ? [text === 'nothing to remove' ? '' : text, entries].filter(Boolean).join('\n') : text);
  },
};
