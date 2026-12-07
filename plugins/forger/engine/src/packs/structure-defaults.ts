/**
 * Fills the structure pack's config from what the repository shows: a `next`
 * dependency adds the server-only guard, workspaces add one boundary group per
 * package that may import what its package.json depends on, and the tree adds the frozen folders
 * and server-only folders of `structure-setup/`. The decisions are pure; the reader and writer are
 * the thin shell.
 */

import {existsSync, readFileSync, writeFileSync} from 'fs';
import {join} from 'path';

import {cyclesOf, STRUCTURE_BASELINE_PATH, STRUCTURE_PATH, writeStructureBaseline, parseStructureConfig, extractorFor, projectFiles, sourceFiles, type Boundary, type ServerGuard, type StructureConfig} from '../checks';
import {forgerPath, readWorkspaces} from '../config';
import type {CommandRunner} from '../ports';
import {treeRules, SERVER_ONLY, type TreeRules} from './structure-setup';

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

export const SERVER_GUARD: ServerGuard = {files: '**/*.server.*', must_import: SERVER_ONLY};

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
  const workspaces = readWorkspaces(root).dirs.map(dir => {
    const own = readManifest(join(root, dir));
    return {dir, name: typeof own.name === 'string' ? own.name : null, deps: dependencyNames(own, DEPENDENCY_KINDS)};
  });
  return {deps: dependencyNames(pkg, ['dependencies', 'devDependencies']), workspaces};
}

/** A listing that fails adds nothing from the tree; the baseline write after it reports why. */
function readTreeRules(root: string, config: StructureConfig, run: CommandRunner): TreeRules {
  try {
    const paths = projectFiles(run).filter(p => existsSync(join(root, p)));
    const importsOf = (p: string): string[] => extractorFor(p)?.extract(readFileSync(join(root, p), 'utf-8')).map(r => r.specifier) ?? [];
    return treeRules(sourceFiles(paths, config).sources, config.folder_limit, importsOf);
  } catch {
    return {frozen: [], server_guards: []};
  }
}

/** What setup added to the config, so it can print it for the owner. */
export interface AppliedDefaults extends StructureDefaults, TreeRules {}

const NOTHING_ADDED = (): AppliedDefaults => ({server_guards: [], boundaries: [], frozen: []});

/**
 * Writes the defaults into `.forger/structure.json` for the lists still empty and
 * returns what it added. Without a runner the tree is not read: the rules it
 * implies need the baseline that records what they find on day one.
 */
export function applyStructureDefaults(root: string, run?: CommandRunner): AppliedDefaults {
  const path = forgerPath(root, STRUCTURE_PATH);
  if (!existsSync(path)) return NOTHING_ADDED();
  let config: Record<string, unknown>;
  let tree: TreeRules = {frozen: [], server_guards: []};
  try {
    const text = readFileSync(path, 'utf-8');
    config = JSON.parse(text) as Record<string, unknown>;
    if (run) tree = readTreeRules(root, parseStructureConfig(text), run);
  } catch {
    return NOTHING_ADDED();
  }
  const defaults = structureDefaults(readStructureFacts(root));
  const empty = (k: string): boolean => !Array.isArray(config[k]) || (config[k] as unknown[]).length === 0;
  const added: AppliedDefaults = {
    server_guards: empty('server_guards') ? [...defaults.server_guards, ...tree.server_guards] : [],
    boundaries: empty('boundaries') ? defaults.boundaries : [],
    frozen: empty('frozen') ? tree.frozen : [],
  };
  const keys = (['server_guards', 'boundaries', 'frozen'] as const).filter(k => added[k].length > 0);
  if (keys.length === 0) return added;
  for (const k of keys) config[k] = added[k];
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
  return added;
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

export interface StructureSetup extends AppliedDefaults {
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
  const unrecorded = run !== undefined && !existsSync(forgerPath(root, STRUCTURE_BASELINE_PATH));
  const added = configWritten ? applyStructureDefaults(root, unrecorded ? run : undefined) : NOTHING_ADDED();
  let baseline: number | null = null;
  let baselineError: string | undefined;
  if (run && unrecorded) {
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
    ...s.server_guards.map(g =>
      g.files === SERVER_GUARD.files
        ? `structure  server-only guard added for ${g.files} (next dependency)`
        : `structure  server-only guard added for ${g.files} (every source file there imports it); a new file there must import it too`
    ),
    ...s.frozen.map(f => `structure  frozen: ${f} is over the folder limit and can only shrink; a new file belongs in a subfolder`),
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
