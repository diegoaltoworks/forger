/**
 * Reads the open bot pull requests, and closes those whose bump the base branch
 * already declares. It never tells the bot to ignore a version.
 */

import type {CapturingRunner, Tracker} from '../../ports';
import {quote} from '../../tracker';
import {botBumps, covers, mayBeMajor, type BotBump, type OpenPr} from './bot-prs';
import {declared, type Manifest} from './manifests';
import {DEPS_LABEL, majorPrefix} from './tickets';
import {rangeFloor} from './version';

function read(capture: CapturingRunner, command: string): string {
  const {stdout, stderr, exitCode} = capture(command);
  if (exitCode !== 0) throw new Error(`${command.split(' ').slice(0, 3).join(' ')} failed: ${stderr.trim().split('\n')[0] || `exit ${exitCode}`}`);
  return stdout;
}

export function readBotBumps(capture: CapturingRunner, baseBranch: string, logins: string[]): BotBump[] {
  const out = read(capture, `gh pr list --state open --base ${quote(baseBranch)} --limit 500 --json number,title,author,files`);
  const prs = JSON.parse(out) as {number: number; title: string; author?: {login?: string}; files?: {path: string}[]}[];
  const open: OpenPr[] = prs.map(p => ({number: p.number, title: p.title, author: p.author?.login ?? '', files: (p.files ?? []).map(f => f.path)}));
  return botBumps(open, logins);
}

/** The lowest version each of the bump's packages declares for it at a commit. */
function floors(capture: CapturingRunner, ref: string, files: string[], name: string): (string | null)[] {
  return files.flatMap(file => {
    const {stdout, exitCode} = capture(`git show ${quote(`${ref}:${file}`)}`);
    if (exitCode !== 0) return [];
    let manifest: Manifest;
    try {
      manifest = JSON.parse(stdout) as Manifest;
    } catch {
      return [null];
    }
    return declared(manifest ?? {})
      .filter(d => d.name === name)
      .map(d => (/[:/]/.test(d.range) ? null : rangeFloor(d.range)));
  });
}

/** The pull request that brought the bump to the base branch, or the commit when none did. */
function madeBy(capture: CapturingRunner, base: string, files: string[], bump: BotBump): string {
  const history = read(capture, `git log --first-parent --max-count=100 --format=%H ${quote(base)} -- ${files.map(quote).join(' ')}`).split('\n').filter(Boolean);
  let first = history[0];
  for (const commit of history) {
    if (!covers(floors(capture, commit, files, bump.name), bump.to)) break;
    first = commit;
  }
  if (first === undefined) return base;
  const {stdout, exitCode} = capture(`gh api ${quote(`repos/{owner}/{repo}/commits/${first}/pulls`)} --jq '.[0].number // empty'`);
  const pr = stdout.trim();
  return exitCode === 0 && /^\d+$/.test(pr) ? `#${pr}` : `commit ${first}`;
}

export interface CloseDeps {
  tracker: Tracker;
  /** git and gh calls. */
  capture: CapturingRunner;
  baseBranch: string;
  botLogins: string[];
}

export interface Closing {
  closed: {pr: number; name: string; version: string; by: string}[];
  /** Why closing stopped part way; null when nothing failed. */
  error: string | null;
}

export function closeSuperseded(deps: CloseDeps): Closing {
  const {capture, tracker, baseBranch} = deps;
  const result: Closing = {closed: [], error: null};
  const bumps = readBotBumps(capture, baseBranch, deps.botLogins);
  if (bumps.length === 0) return result;
  read(capture, `git fetch origin ${quote(baseBranch)}`);
  const base = `origin/${baseBranch}`;
  const manifests = read(capture, `git ls-tree -r --name-only ${quote(base)}`)
    .split('\n')
    .filter(f => /(^|\/)package\.json$/.test(f) && !/(^|\/)node_modules\//.test(f));
  const tickets = tracker.list({state: 'open', label: DEPS_LABEL, limit: 10000});
  for (const bump of bumps) {
    const files = bump.dirs.length === 0 ? manifests : bump.dirs.map(d => (d === '.' ? 'package.json' : `${d}/package.json`));
    if (!covers(floors(capture, base, files, bump.name), bump.to)) continue;
    if (mayBeMajor(bump) && tickets.some(t => t.title.startsWith(majorPrefix(bump.name)))) continue;
    const by = madeBy(capture, base, files, bump);
    const comment = `Superseded: ${baseBranch} already has ${bump.name} at ${bump.to} or above, from ${by}.`;
    const {stderr, exitCode} = capture(`gh pr close ${bump.pr} --comment ${quote(comment)}`);
    if (exitCode !== 0) {
      result.error = `could not close #${bump.pr}: ${stderr.trim() || `exit ${exitCode}`}`;
      break;
    }
    result.closed.push({pr: bump.pr, name: bump.name, version: bump.to, by});
  }
  return result;
}

export function formatClosing({closed}: Pick<Closing, 'closed'>): string {
  return closed.length === 0 ? 'Closed: none' : ['Closed:', ...closed.map(c => `  #${c.pr} ${c.name} ${c.version} (made by ${c.by})`)].join('\n');
}
