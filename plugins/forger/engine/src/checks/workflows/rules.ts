/** The runtime and cache checks of the ci pack, and the opinions and finding shape all its checks share. Pure. */

import type {Finding} from '../waivers';
import type {Workflow} from './reader';
import type {Runtime, Site} from './versions';

const RUNTIME_OPINION = 'ci.one-runtime-version';
const CACHE_OPINION = 'ci.cache-refreshes';
export const TESTED_ONCE_OPINION = 'ci.tested-once';
export const SUITE_ONCE_OPINION = 'ci.suite-once';
export const CI_OPINIONS: readonly string[] = [RUNTIME_OPINION, CACHE_OPINION, TESTED_ONCE_OPINION, SUITE_ONCE_OPINION];

/** A finding with what tells it from another in the same file, which the baseline records. */
export interface Observation extends Finding {
  key: string;
}

export const observation = (opinion: string, file: string, line: number, key: string, detail: string): Observation => ({file, line, rule: opinion, opinion, detail, key});

/** The site the others are compared with: the version file's, else the version named most, the first on a tie. */
function reference(sites: Site[]): Site | undefined {
  const fixed = sites.filter(s => !s.floating);
  const count = (version: string) => fixed.filter(s => s.version === version).length;
  return fixed.find(s => s.source === 'version-file') ?? [...fixed].sort((a, b) => count(b.version) - count(a.version))[0];
}

export function runtimeFindings(sites: Site[]): Observation[] {
  const byRuntime = new Map<Runtime, Site[]>();
  for (const s of sites) byRuntime.set(s.runtime, [...(byRuntime.get(s.runtime) ?? []), s]);
  return [...byRuntime].flatMap(([runtime, all]) => {
    const wanted = reference(all);
    return all.flatMap(s => {
      const key = `${runtime}@${s.version}`;
      if (s.floating) return [observation(RUNTIME_OPINION, s.file, s.line, key, `${runtime} is named by the floating tag "${s.version}"; name one exact version`)];
      if (!wanted || s.version === wanted.version) return [];
      return [observation(RUNTIME_OPINION, s.file, s.line, key, `${runtime} ${s.version} here, but ${wanted.file} names ${wanted.version}; name one version everywhere`)];
    });
  });
}

const LOCKFILES = /^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|Pipfile\.lock|uv\.lock|Gemfile\.lock|composer\.lock|gradle\.lockfile|requirements[\w.-]*\.txt)$/;

/** True when nothing in the key but a lockfile hash can change from one run to the next. */
function onlyLockfiles(key: string): boolean {
  let hashed = false;
  for (const [, body = ''] of key.matchAll(/\$\{\{(.*?)\}\}/g)) {
    const expression = body.trim();
    const hash = /^hashFiles\((.*)\)$/.exec(expression);
    if (hash) {
      const files = [...(hash[1] ?? '').matchAll(/'([^']*)'/g)].map(m => (m[1] ?? '').slice((m[1] ?? '').lastIndexOf('/') + 1));
      if (files.length === 0 || !files.every(f => LOCKFILES.test(f))) return false;
      hashed = true;
    } else if (!/^(runner|matrix|env|vars)\./.test(expression)) return false;
  }
  return hashed;
}

export function cacheFindings(workflows: Workflow[]): Observation[] {
  return workflows.flatMap(w =>
    w.jobs.flatMap(job =>
      job.caches
        .filter(c => c.restoreKeys.trim() === '' && onlyLockfiles(c.key))
        .map(c => observation(CACHE_OPINION, w.file, c.line, c.key, `the cache key "${c.key}" changes only with a lockfile and has no restore-keys, so the first cache saved is never replaced; add a changing part to the key and a restore-keys prefix`))
    )
  );
}
