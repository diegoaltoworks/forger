/**
 * `forger install`: one command that installs or updates every part of forger
 * on this machine to one version and reports one table. Every effect goes
 * through `ctx.deps.shell`, so the steps are tested without a network or a
 * harness; nothing is edited by hand, the harness's own plugin commands and
 * git do the changes.
 */

import {existsSync, readFileSync} from 'fs';
import {homedir, hostname} from 'os';
import {join, resolve, sep} from 'path';

import {loadConfig} from '../../config';
import {RunnerLock, pidAlive, viewLease} from '../../loop';
import {installedForger, isOlderVersion, parseLock, readEngineVersion} from '../../packs';
import {exitCodeOf} from '../../ports';
import {supervisorHolder} from '../../supervisor';
import type {Command, CommandContext} from '../command';
import {readSupervisorEngine, supervisorLeaseStore} from '../supervise/lease';
import {inspect, onPath, pathLine, planLink, writeLink} from './link';
import {enginesFolder, installVersion, namedEngine} from './pinned';
import {readProjects} from './projects';

const REPO_URL = 'https://github.com/diegoaltoworks/forger';
const MARKETPLACE = 'diegoaltoworks/forger';
const PLUGIN = 'forger@forger';
const UPDATE_BRANCH = 'chore/forger-update';

export type Shell = NonNullable<CommandContext['deps']['shell']>;

export interface Row {
  part: string;
  before: string;
  after: string;
  todo: string;
}

export function realShell(argv: string[], cwd?: string): {exitCode: number; stdout: string; stderr: string} {
  try {
    const r = Bun.spawnSync(argv, {...(cwd ? {cwd} : {}), stdout: 'pipe', stderr: 'pipe'});
    return {exitCode: exitCodeOf(r.exitCode), stdout: r.stdout.toString(), stderr: r.stderr.toString()};
  } catch (e) {
    return {exitCode: 127, stdout: '', stderr: (e as Error).message};
  }
}

function semver(tag: string): number[] {
  return tag.replace(/^v/, '').split('.').map(Number);
}

/** The highest release tag of the form vMAJOR.MINOR.PATCH among `git ls-remote --tags --refs` lines, null when there is none. */
export function latestTag(lsRemote: string): string | null {
  const tags = [...lsRemote.matchAll(/refs\/tags\/(v\d+\.\d+\.\d+)\s*$/gm)].map(m => m[1] as string);
  tags.sort((a, b) => {
    const [x, y] = [semver(a), semver(b)];
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
    return 0;
  });
  return tags.at(-1) ?? null;
}

export interface Loop {
  repo: string;
  pid: number;
  folder: string | null;
  version: string | null;
}

/** The live runner of each repository set up on this machine, with the engine folder it recorded. */
export function liveLoops(projects: string[]): Loop[] {
  const found: Loop[] = [];
  for (const repo of projects) {
    try {
      const lock = new RunnerLock(join(repo, loadConfig(repo).paths.lock));
      const pid = lock.liveHolder();
      if (pid === null) continue;
      const folder = lock.holderFolder();
      found.push({repo, pid, folder, version: folder === null ? null : readEngineVersion(folder)});
    } catch {
      // a repository whose config cannot be read has no loop to name
    }
  }
  return found;
}

export function inside(folder: string, parent: string): boolean {
  const [f, p] = [resolve(folder), resolve(parent)];
  return f === p || f.startsWith(p + sep);
}

function settingsOf(home: string): {enabled: boolean | null; env: string | null} {
  const file = join(home, '.claude', 'settings.json');
  if (!existsSync(file)) return {enabled: null, env: null};
  try {
    const v = JSON.parse(readFileSync(file, 'utf-8')) as {enabledPlugins?: Record<string, unknown>; env?: Record<string, unknown>};
    const flag = v.enabledPlugins?.[PLUGIN];
    const env = v.env?.FORGER_PLUGIN_ROOT;
    return {enabled: typeof flag === 'boolean' ? flag : null, env: typeof env === 'string' ? env : null};
  } catch {
    return {enabled: null, env: null};
  }
}

export function packsOf(repo: string): string | null {
  const lock = join(repo, '.forger', 'forger.lock.json');
  if (!existsSync(lock)) return null;
  try {
    return parseLock(readFileSync(lock, 'utf-8')).forger ?? null;
  } catch {
    return null;
  }
}

/** Upgrades one repository's packs on a branch and lands them by pull request; returns what is still to do, '' when done. */
function upgradeRepo(sh: Shell, repo: string, engineRoot: string, version: string): string {
  const work = (...args: string[]) => sh(['bun', join(engineRoot, 'bin', 'work.ts'), ...args], repo);
  const git = (...args: string[]) => sh(['git', '-C', repo, ...args]);
  let base = 'main';
  try {
    base = loadConfig(repo).base_branch;
  } catch {
    // the default stands
  }
  if (git('status', '--porcelain').stdout.trim() !== '') return 'the checkout is not clean; run /forger:update there';
  if (git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim() !== base) return `the checkout is not on ${base}; run /forger:update there`;
  if (git('switch', '-c', UPDATE_BRANCH).exitCode !== 0) return `could not make ${UPDATE_BRANCH}; run /forger:update there`;
  const back = () => {
    git('switch', base);
    git('branch', '-D', UPDATE_BRANCH);
  };
  const up = work('setup', '--upgrade', '--json');
  if (up.exitCode !== 0) {
    back();
    return 'setup --upgrade failed; run /forger:update there';
  }
  if (git('status', '--porcelain').stdout.trim() === '') {
    back();
    return '';
  }
  let review: unknown[] = [];
  try {
    review = (JSON.parse(up.stdout) as {review?: unknown[]}).review ?? [];
  } catch {
    review = [];
  }
  if (review.length > 0) return `${UPDATE_BRANCH} holds files to settle; run /forger:update there`;
  if (work('check').exitCode !== 0) return `check fails on ${UPDATE_BRANCH}; run /forger:update there`;
  git('add', '-A');
  if (git('commit', '-m', `chore: upgrade forger packs to ${version}`).exitCode !== 0) return `could not commit on ${UPDATE_BRANCH}; run /forger:update there`;
  if (git('push', '-u', 'origin', UPDATE_BRANCH).exitCode !== 0) return `could not push ${UPDATE_BRANCH}; run /forger:update there`;
  const body = `Upgrades the forger packs to ${version}.\n\n## Acceptance\n\n- [ ] \`bun plugins/forger/bin/work.ts check\` exits 0\n`;
  const pr = sh(['gh', 'pr', 'create', '--base', base, '--head', UPDATE_BRANCH, '--title', `chore: upgrade forger packs to ${version}`, '--body', body], repo);
  const n = /\/pull\/(\d+)/.exec(pr.stdout)?.[1];
  if (pr.exitCode !== 0 || !n) return 'could not open the pull request; run /forger:update there';
  if (work('verify', '--pr', n).exitCode !== 0 || work('merge', '--pr', n).exitCode !== 0) return `pull request #${n} is open and not merged; see work verify --pr ${n}`;
  return '';
}

export function table(rows: Row[]): string[] {
  const head: Row = {part: 'part', before: 'before', after: 'after', todo: 'to do'};
  const all = [head, ...rows];
  const w = (k: keyof Row) => Math.max(...all.map(r => r[k].length));
  const [a, b, c] = [w('part'), w('before'), w('after')];
  return all.map(r => `${r.part.padEnd(a)}  ${r.before.padEnd(b)}  ${r.after.padEnd(c)}  ${r.todo}`.trimEnd());
}

/** For `install`, a bare `--repos` means every set-up repository; elsewhere `--repos` takes a list of paths. */
export function installArgs(argv: string[]): string[] {
  if (argv.find(a => !a.startsWith('-')) !== 'install') return argv;
  return argv.map((a, i) => (a === '--repos' && (argv[i + 1] === undefined || argv[i + 1]?.startsWith('-') || argv[i + 1] === 'install') ? '--repos=all' : a));
}

/** The release tag named by `--version`, else the latest one on the remote; null when it cannot be read. */
export function targetTag(sh: Shell, named: string | undefined): string | null {
  if (named) return `v${named.replace(/^v/, '')}`;
  const remote = sh(['git', 'ls-remote', '--tags', '--refs', REPO_URL]);
  return remote.exitCode === 0 ? latestTag(remote.stdout) : null;
}

export const NO_TAGS = 'Could not read the release tags of forger; check the network and run install again, or name one with --version.';

export type Installed = {ok: true; version: string; engine: string; parts: Row[]} | {ok: false; error: string};

/**
 * Brings the engine, launcher and plugin to the tag and, with `repos`, the packs of each repository with no live engine.
 * `only` limits what it says about and does to repositories; a live engine of any of them still holds the engine folder.
 */
export function installAll(ctx: CommandContext, tag: string, repos: boolean, only?: string[]): Installed {
  const env = ctx.deps.env ?? process.env;
  const home = env.HOME || homedir();
  const sh: Shell = ctx.deps.shell ?? realShell;
  const fail = (error: string): Installed => ({ok: false, error});
    const version = tag.slice(1);
    const engineDir = join(home, '.forger', 'engine');
    const engineRoot = join(engineDir, 'plugins', 'forger');
    const projects = readProjects(home).filter(p => existsSync(p));
    const rows: Row[] = [];

    // 1. the engine clone
    const beforeEngine = readEngineVersion(engineRoot);
    const cloned = existsSync(join(engineDir, '.git'));
    const at = cloned ? sh(['git', '-C', engineDir, 'describe', '--tags', '--exact-match']).stdout.trim() : '';
    if (!cloned || at !== tag) {
      const running = liveLoops(projects).find(l => l.folder !== null && inside(l.folder, engineDir));
      if (running) return fail(`Will not move ${engineDir}: the loop in ${running.repo} (pid ${running.pid}) runs its engine from it. Run forger halt --wait there first, then run install again, or run forger install --restart in that project.`);
      const moved = cloned
        ? sh(['git', '-C', engineDir, 'fetch', '--depth', '1', 'origin', 'tag', tag]).exitCode === 0 && sh(['git', '-C', engineDir, 'checkout', '--detach', tag]).exitCode === 0
        : sh(['git', 'clone', '--depth', '1', '--branch', tag, REPO_URL, engineDir]).exitCode === 0;
      if (!moved) return fail(`Could not bring ${engineDir} to ${tag}; nothing else was changed.`);
    }
    const afterEngine = readEngineVersion(engineRoot);
    rows.push({part: 'engine', before: beforeEngine ?? 'none', after: afterEngine ?? 'unknown', todo: afterEngine === version ? '' : `${engineDir} does not read as ${version}`});

    // 2. the launcher link
    const dir = resolve(ctx.values.dir ?? join(home, '.local', 'bin'));
    const linkPath = join(dir, 'forger');
    const launcher = join(engineRoot, 'bin', 'forger');
    const occupant = inspect(linkPath);
    const plan = planLink(occupant, launcher);
    let linkTodo = '';
    if (plan.action === 'refuse') linkTodo = `will not replace ${linkPath}: ${plan.why}`;
    else if (plan.action !== 'unchanged') writeLink(linkPath, launcher);
    else if (!onPath(dir, env.PATH)) linkTodo = `add this line to your shell profile: ${pathLine(dir)}`;
    rows.push({part: 'launcher', before: occupant.kind === 'none' ? 'none' : occupant.kind === 'launcher' ? 'linked' : 'other', after: plan.action === 'refuse' ? 'other' : 'linked', todo: linkTodo});

    // 3. the harness's plugin
    const settings = settingsOf(home);
    const had = installedForger(home);
    const hasClaude = sh(['claude', '--version']).exitCode === 0;
    let pluginTodo = '';
    if (!hasClaude) {
      rows.push({part: 'plugin', before: had?.version ?? 'none', after: had?.version ?? 'none', todo: 'no claude command found; a harness that needs no plugin has nothing to do here'});
    } else {
      const failed: string[] = [];
      const call = (...args: string[]) => {
        const r = sh(['claude', 'plugin', ...args]);
        if (r.exitCode !== 0) failed.push(args.join(' '));
        return r.exitCode === 0;
      };
      const older = had !== null && (had.version === null || had.version !== version);
      if (had === null) {
        call('marketplace', 'add', MARKETPLACE);
        call('marketplace', 'update', 'forger');
        call('install', PLUGIN);
      } else if (older) {
        call('marketplace', 'update', 'forger');
        call('update', PLUGIN);
      }
      if (settings.enabled === false) call('enable', PLUGIN);
      const now = installedForger(home);
      if (failed.length > 0) pluginTodo = `claude plugin ${failed[0]} failed; run it by hand`;
      else if (now === null) pluginTodo = `claude plugin install ${PLUGIN} did not install it`;
      else if (now.version !== version) pluginTodo = `the marketplace still serves ${now.version ?? 'an unreadable version'}; run claude plugin marketplace update forger, then claude plugin update ${PLUGIN}`;
      else if (older || had === null) pluginTodo = 'restart the harness so its commands load';
      rows.push({part: 'plugin', before: had ? (had.version ?? 'unknown') : 'none', after: now ? (now.version ?? 'unknown') : 'none', todo: pluginTodo});
    }

    // 4. the engine-location variable
    const value = env.FORGER_PLUGIN_ROOT || settings.env;
    const want = `export FORGER_PLUGIN_ROOT="${engineRoot}"`;
    rows.push({part: 'FORGER_PLUGIN_ROOT', before: value || 'unset', after: value || 'unset', todo: value && resolve(value) === resolve(engineRoot) ? '' : value ? `points elsewhere; to use this engine: ${want}` : `set it for the harness's sessions: ${want}`});

    const scope = only ?? projects;

    // 5. set-up repositories
    const busy = new Set(liveLoops(projects).map(l => l.repo));
    for (const repo of scope) {
      const packs = packsOf(repo);
      if (packs === null || !isOlderVersion(packs, version)) continue;
      const named = namedEngine(repo);
      if (named !== null) {
        rows.push({part: `repo ${repo}`, before: packs, after: packs, todo: `it names engine ${named}; its own to update`});
        continue;
      }
      let todo = busy.has(repo) ? 'an engine is alive there; upgrade after it ends: /forger:update' : repos ? '' : 'run install --repos, or /forger:update there';
      let after = packs;
      if (repos && !busy.has(repo)) {
        todo = upgradeRepo(sh, repo, engineRoot, version);
        after = todo === '' ? (packsOf(repo) ?? version) : packs;
      }
      rows.push({part: `repo ${repo}`, before: packs, after, todo});
    }

    // 6. loops on another version
    const supervisorHead = existsSync(join(engineDir, '.git')) ? sh(['git', '-C', engineRoot, 'rev-parse', '--short', 'HEAD']).stdout.trim() : '';
    for (const loop of liveLoops(scope)) {
      const seen = loop.version ?? 'unknown';
      if (loop.version === version || (loop.folder !== null && inside(loop.folder, enginesFolder(home)))) continue;
      rows.push({part: `loop ${loop.repo}`, before: seen, after: seen, todo: `forger halt pause --wait in ${loop.repo}, then start the loop again so it runs ${version}`});
    }
    for (const repo of scope.filter(p => namedEngine(p) === null)) {
      try {
        const sub = ctx.at(repo);
        const holder = supervisorHolder(viewLease(supervisorLeaseStore(sub).readLease(), new Date(), {host: hostname(), isAlive: pidAlive}));
        const ran = readSupervisorEngine(sub);
        if (holder === null || supervisorHead === '' || (ran !== null && ran.version === supervisorHead)) continue;
        rows.push({part: `supervisor ${repo}`, before: ran?.version ?? 'unknown', after: ran?.version ?? 'unknown', todo: `stop the supervisor in ${repo} and run forger supervise again so it runs ${version}`});
      } catch {
        // a repository without a readable lease has no supervisor to name
      }
    }

    return {ok: true, version, engine: engineDir, parts: rows};
}

export const install: Command = {
  name: 'install',
  needs: 'none',
  flags: ['version', 'repos', 'dir', 'json', 'engine'],
  help: `  install --engine V [--json]
                   Install one release into ~/.forger/engines/V, for the projects that name it in .forger/engine-version.
                   An installed version is never changed, and nothing else on the machine is touched.
  install [--version V] [--repos] [--dir DIR] [--json]
                   Install forger on this machine, or bring it to one version when it is already there; running it again changes nothing.
                   It moves ~/.forger/engine to the latest release tag (or V), cloning it when missing, and refuses while a loop's engine runs from it,
                   links the launcher (as link does), brings the harness's forger plugin to the same version with the harness's own plugin commands,
                   says whether the engine-location variable is set and prints the line to set when it is not, lists the set-up repositories whose packs are behind,
                   and lists each loop that runs another version with the command that restarts it. With --repos it also upgrades the packs of each repository with no live engine, on a branch, landed by pull request.
                   It ends with one table: each part, the version before, the version after and what is still to do. It edits no shell profile and no harness settings file`,
  run(ctx) {
    const json = ctx.values.json === true;
    const fail = (message: string): void => {
      if (json) ctx.out(JSON.stringify({error: message}));
      else ctx.err(message);
      ctx.setExitCode(1);
    };
    if (ctx.values.engine !== undefined) {
      const env = ctx.deps.env ?? process.env;
      const got = installVersion(ctx.deps.shell ?? realShell, env.HOME || homedir(), REPO_URL, ctx.values.engine);
      if (!got.ok) return fail(got.error);
      if (json) ctx.out(JSON.stringify({version: got.version, folder: got.folder, action: got.action}));
      else ctx.out(`${got.action}: forger ${got.version} at ${got.folder}`);
      return;
    }
    const tag = targetTag(ctx.deps.shell ?? realShell, ctx.values.version);
    if (tag === null) return fail(NO_TAGS);
    const done = installAll(ctx, tag, ctx.values.repos !== undefined);
    if (!done.ok) return fail(done.error);
    const {version, engine, parts} = done;
    if (json) ctx.out(JSON.stringify({version, engine, parts}));
    else ctx.out([`forger ${version}`, ...table(parts)].join('\n'));
  },
};
