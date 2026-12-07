/**
 * Fills the structure pack's config from what the repository shows: a `next`
 * dependency adds the server-only guard, workspaces add one boundary group per
 * package that may import what its package.json depends on. The decisions are pure; the reader and
 * writer are the thin shell. Nothing is frozen by default.
 */

import {existsSync, readdirSync, readFileSync, statSync, writeFileSync} from 'fs';
import {join} from 'path';

import {cyclesOf, STRUCTURE_BASELINE_PATH, STRUCTURE_PATH, writeStructureBaseline, type Boundary, type ServerGuard} from '../checks';
import {forgerPath} from '../config';
import type {CommandRunner} from '../ports';

export interface WorkspacePackage {
  /** Relative to the root, `/`-separated. */
  dir: string;
  /** Null when its package.json is missing, unreadable or unnamed. */
  name: string | null;
  /** Dependency names of every kind. */
  deps: string[];
}

export interface StructureFacts {
  deps: string[];
  workspaces: WorkspacePackage[];
}

export interface StructureDefaults {
  server_guards: ServerGuard[];
  boundaries: Boundary[];
}

const DEPENDENCY_KINDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

export const SERVER_GUARD: ServerGuard = {files: '**/*.server.*', must_import: 'server-only'};

/** The settings the facts imply; pure. */
export function structureDefaults(facts: StructureFacts): StructureDefaults {
  return {
    server_guards: facts.deps.includes('next') ? [SERVER_GUARD] : [],
    boundaries: facts.workspaces.map(from => ({
      name: from.dir,
      paths: [`${from.dir}/**`],
      may_import: facts.workspaces.filter(to => to.dir !== from.dir && to.name !== null && from.deps.includes(to.name)).map(to => to.dir),
    })),
  };
}

/** The groups that may import each other, directly or through others; pure. */
export function boundaryCycles(boundaries: Boundary[]): string[][] {
  return cyclesOf(new Map(boundaries.map(b => [b.name, b.may_import]))).map(group => [...group].sort());
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** A workspace pattern is a directory or `<dir>/*`; other globs are not expanded. */
function expand(root: string, pattern: string): string[] {
  const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
  if (clean === '' || clean.startsWith('!') || clean.startsWith('/') || clean.split('/').includes('..')) return [];
  if (!clean.includes('*')) return isDir(join(root, clean)) ? [clean] : [];
  if (!/^[^*]+\/\*$/.test(clean)) return [];
  const parent = clean.slice(0, -2);
  if (!isDir(join(root, parent))) return [];
  return readdirSync(join(root, parent))
    .filter(n => !n.startsWith('.') && n !== 'node_modules' && isDir(join(root, parent, n)))
    .map(n => `${parent}/${n}`);
}

function pnpmPatterns(text: string): string[] {
  const out: string[] = [];
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^packages\s*:/.test(line)) inPackages = true;
    else if (/^\S/.test(line)) inPackages = false;
    else if (inPackages) {
      const m = /^\s*-\s*['"]?([^'"#\s]+)['"]?/.exec(line);
      if (m) out.push(m[1]);
    }
  }
  return out;
}

/** An unreadable package.json yields an empty one, since setup must not fail on it. */
function readManifest(dir: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf-8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function dependencyNames(pkg: Record<string, unknown>, kinds: string[]): string[] {
  return kinds.flatMap(k => (typeof pkg[k] === 'object' && pkg[k] !== null && !Array.isArray(pkg[k]) ? Object.keys(pkg[k] as object) : []));
}

export function readStructureFacts(root: string): StructureFacts {
  const pkg = readManifest(root);
  const ws = pkg.workspaces;
  const list = Array.isArray(ws) ? ws : ws && typeof ws === 'object' ? (ws as {packages?: unknown}).packages : undefined;
  const patterns = Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [];
  const pnpm = join(root, 'pnpm-workspace.yaml');
  if (existsSync(pnpm)) patterns.push(...pnpmPatterns(readFileSync(pnpm, 'utf-8')));
  const workspaces = [...new Set(patterns.flatMap(p => expand(root, p)))].sort().map(dir => {
    const own = readManifest(join(root, dir));
    return {dir, name: typeof own.name === 'string' ? own.name : null, deps: dependencyNames(own, DEPENDENCY_KINDS)};
  });
  return {deps: dependencyNames(pkg, ['dependencies', 'devDependencies']), workspaces};
}

/**
 * Writes the defaults into `.forger/structure.json` for the lists still empty and
 * returns the boundary groups it added, so setup can print them for the owner.
 */
export function applyStructureDefaults(root: string): {server_guards: number; boundaries: Boundary[]} {
  const path = forgerPath(root, STRUCTURE_PATH);
  const none = {server_guards: 0, boundaries: [] as Boundary[]};
  if (!existsSync(path)) return none;
  let config: Record<string, unknown>;
  try {
    config = JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>;
  } catch {
    return none;
  }
  const defaults = structureDefaults(readStructureFacts(root));
  const empty = (k: string): boolean => !Array.isArray(config[k]) || (config[k] as unknown[]).length === 0;
  const added = {
    server_guards: empty('server_guards') ? defaults.server_guards : [],
    boundaries: empty('boundaries') ? defaults.boundaries : [],
  };
  if (added.server_guards.length === 0 && added.boundaries.length === 0) return none;
  if (added.server_guards.length > 0) config.server_guards = added.server_guards;
  if (added.boundaries.length > 0) config.boundaries = added.boundaries;
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
  return {server_guards: added.server_guards.length, boundaries: added.boundaries};
}

const OPTIONAL_RULES = ['boundaries', 'server_guards', 'frozen'] as const;
export type OffRule = (typeof OPTIONAL_RULES)[number];

function rulesOff(root: string): OffRule[] {
  try {
    const config = JSON.parse(readFileSync(forgerPath(root, STRUCTURE_PATH), 'utf-8')) as Record<string, unknown>;
    return OPTIONAL_RULES.filter(k => !Array.isArray(config[k]) || (config[k] as unknown[]).length === 0);
  } catch {
    return [];
  }
}

export interface StructureSetup {
  server_guards: number;
  /** The boundary groups added, for the owner to check. */
  boundaries: Boundary[];
  /** Added boundary groups that depend on each other. */
  cycles: string[][];
  /** Keys of the rules still empty in a config this install wrote. */
  off: OffRule[];
  /** Entries recorded in the new baseline; null when none was written. */
  baseline: number | null;
  /** Why no baseline was written, when the listing of files failed (not a git repository). */
  baselineError?: string;
}

/**
 * What an install of the structure pack finishes: defaults from the repo's facts
 * when its config was just written, and the baseline when none exists, so the
 * repository starts green. Without a runner (no git listing) no baseline is written.
 */
export function finishStructure(root: string, configWritten: boolean, run?: CommandRunner): StructureSetup {
  const added = configWritten ? applyStructureDefaults(root) : {server_guards: 0, boundaries: [] as Boundary[]};
  let baseline: number | null = null;
  let baselineError: string | undefined;
  if (run && !existsSync(forgerPath(root, STRUCTURE_BASELINE_PATH))) {
    try {
      baseline = writeStructureBaseline(root, run);
    } catch (e) {
      baselineError = (e as Error).message;
    }
  }
  const off = configWritten ? rulesOff(root) : [];
  return {...added, cycles: boundaryCycles(added.boundaries), off, baseline, ...(baselineError ? {baselineError} : {})};
}

export function formatStructureSetup(s: StructureSetup): string[] {
  return [
    ...(s.server_guards > 0 ? ['structure  server-only guard added for **/*.server.* (next dependency)'] : []),
    ...(s.boundaries.length > 0
      ? [
          'structure  boundary groups, may_import taken from each package.json; edit it in .forger/structure.json:',
          ...s.boundaries.map(b => `             ${b.name} (${b.paths.join(', ')}) may import ${b.may_import.join(', ') || 'no other group'}`),
        ]
      : []),
    ...s.cycles.map(c => `structure  finding: dependency cycle between ${c.join(', ')}; written as declared, for you to break or keep`),
    ...s.off.map(k => `structure  ${k} is off: nothing in the repository told setup what to write; the key "${k}" in ${STRUCTURE_PATH} turns it on`),
    ...(s.baselineError ? [`structure  no baseline written (${s.baselineError}); run "check structure --baseline" in the repository`] : []),
    ...(s.baseline !== null ? [`structure  baseline recorded: ${s.baseline} existing finding(s) in ${STRUCTURE_BASELINE_PATH}`] : []),
  ];
}
