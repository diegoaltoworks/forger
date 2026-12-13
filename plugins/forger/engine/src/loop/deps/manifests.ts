/**
 * The direct dependencies of the root package and of each workspace package,
 * with the version in use: the installed one, or the lowest the declared range
 * names when nothing as new is installed. Reads files only.
 */

import {existsSync, readFileSync} from 'fs';
import {dirname, join} from 'path';

import {readWorkspaces} from '../../config';
import type {Unmeasured, Use} from './plan';
import {compareSemver, parseSemver, rangeFloor} from './version';

const KINDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

/** A name safe to hand to a shell and to join into a path. */
const NAME = /^(@[A-Za-z0-9~][\w.~-]*\/)?[A-Za-z0-9_~][\w.~-]*$/;

export interface Manifests {
  uses: Use[];
  not_measured: Unmeasured[];
}

export type Manifest = Partial<Record<(typeof KINDS)[number], Record<string, unknown>>> & {name?: unknown; version?: unknown};

function readManifest(root: string, file: string): Manifest {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, file), 'utf-8'));
    if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
    return parsed as Manifest;
  } catch (e) {
    throw new Error(`cannot read ${file}: ${(e as Error).message}`);
  }
}

function installedVersion(root: string, dir: string, name: string): string | null {
  for (let at = dir; ; at = dirname(at)) {
    const file = join(at, 'node_modules', name, 'package.json');
    if (existsSync(join(root, file))) {
      const version = readManifest(root, file).version;
      return typeof version === 'string' && parseSemver(version) ? version : null;
    }
    if (at === '.') return null;
  }
}

function inUse(installed: string | null, floor: string | null): string | null {
  if (installed === null || floor === null) return installed ?? floor;
  return compareSemver(parseSemver(installed)!, parseSemver(floor)!) >= 0 ? installed : floor;
}

/** Each dependency a manifest declares: the key it is declared as, the package that is, and its range. */
export function declared(manifest: Manifest): {key: string; name: string; spec: string; range: string}[] {
  return [...new Map(KINDS.flatMap(kind => Object.entries(manifest[kind] ?? {})))].flatMap(([key, spec]) => {
    if (typeof spec !== 'string') return [];
    const alias = /^npm:(@?[^@]+)(?:@(.*))?$/.exec(spec);
    return [{key, spec, name: alias ? (alias[1] ?? key) : key, range: alias ? (alias[2] ?? '') : spec}];
  });
}

/** Null when the root has no package.json. */
export function readDependencies(root: string): Manifests | null {
  if (!existsSync(join(root, 'package.json'))) return null;
  const workspaces = readWorkspaces(root);
  const packages = ['.', ...workspaces.dirs]
    .filter(dir => existsSync(join(root, dir, 'package.json')))
    .map(dir => ({dir, manifest: readManifest(root, join(dir, 'package.json'))}));
  const local = new Set(packages.map(p => p.manifest.name));
  const result: Manifests = {uses: [], not_measured: workspaces.unread.map(p => ({what: p, why: 'this workspace pattern is not expanded'}))};
  for (const {dir, manifest} of packages) {
    for (const {key, spec, name, range} of declared(manifest)) {
      if (spec.startsWith('workspace:') || local.has(key)) continue;
      const skip = (why: string): void => void result.not_measured.push({what: `${key} in ${dir}`, why});
      if (/[:/]/.test(range)) skip(`${spec} does not come from the registry`);
      else if (!NAME.test(key) || !NAME.test(name)) skip('not a package name');
      else {
        const version = inUse(installedVersion(root, dir, key), rangeFloor(range));
        if (version === null) skip(`${JSON.stringify(spec)} names no version and none is installed`);
        else result.uses.push({name, dir, version});
      }
    }
  }
  return result;
}
