/**
 * Which version each dependency should move to: the newest stable one that has
 * been published for the cooldown, or the release that fixes an advisory
 * however young. Pure: the manifests, the registry answers, the advisories and
 * the clock are passed in.
 */

import {compareSemver, parseSemver, type Version} from './version';

const DAY_MS = 24 * 60 * 60 * 1000;

/** One package's use of a dependency. */
export interface Use {
  name: string;
  /** The folder of the package that declares it; `.` for the root. */
  dir: string;
  version: string;
}

/** What the registry says about one package. */
export interface Published {
  versions: string[];
  /** Version -> ISO publish time. */
  time: Record<string, string>;
  /** The version the registry tags as stable, or null. */
  latest: string | null;
}

export interface Unmeasured {
  what: string;
  why: string;
}

export interface Move {
  name: string;
  target: string;
  in: {dir: string; version: string}[];
  /** The advisories the target fixes. */
  advisories?: string[];
}

/** One advisory that affects the project. */
export interface Advisory {
  id: string;
  package: string;
  /** The first version that fixes it. */
  fixed: string;
}

export interface Held {
  name: string;
  version: string;
  /** The day, `YYYY-MM-DD` in UTC, the cooldown ends. */
  until: string;
}

export interface DependencyPlan {
  bumps: Move[];
  majors: Move[];
  held: Held[];
  not_measured: Unmeasured[];
}

interface Release {
  text: string;
  version: Version;
  /** When the cooldown on it ends. */
  ripe: number;
}

/** The stable releases up to the stable tag, oldest version first; one with no publish time is left out. */
function releases(published: Published, cooldownDays: number): Release[] {
  const latest = published.latest === null ? null : parseSemver(published.latest);
  if (latest === null) return [];
  return published.versions
    .flatMap(text => {
      const version = parseSemver(text);
      const at = Date.parse(published.time[text] ?? '');
      if (!version || version.pre !== '' || compareSemver(version, latest) > 0 || Number.isNaN(at)) return [];
      return [{text, version, ripe: at + cooldownDays * DAY_MS}];
    })
    .sort((a, b) => compareSemver(a.version, b.version));
}

export function planDependencies(uses: Use[], registry: Map<string, Published>, cooldownDays: number, now: Date, advisories: Advisory[] = []): DependencyPlan {
  const plan: DependencyPlan = {bumps: [], majors: [], held: [], not_measured: []};
  for (const name of [...new Set(uses.map(u => u.name))].sort()) {
    const published = registry.get(name)!;
    const all = releases(published, cooldownDays);
    if (all.length === 0) {
      plan.not_measured.push({what: name, why: 'the registry names no stable release with a publish time'});
      continue;
    }
    const mine = uses.filter(u => u.name === name).flatMap(u => {
      const version = parseSemver(u.version);
      return version ? [{dir: u.dir, text: u.version, version}] : [];
    });
    const open = advisories.flatMap(a => {
      const fixed = a.package === name ? parseSemver(a.fixed) : null;
      return fixed && mine.some(u => compareSemver(fixed, u.version) > 0) ? [{id: a.id, fixed}] : [];
    });
    const need = open.map(a => a.fixed).sort(compareSemver).at(-1);
    let target = all.filter(r => r.ripe <= now.getTime()).at(-1);
    // The lowest release with the fix, so no more unripe code comes in than the fix needs.
    if (need && !(target && compareSemver(target.version, need) >= 0)) {
      const fix = all.find(r => compareSemver(r.version, need) >= 0);
      if (fix) target = fix;
      else plan.not_measured.push({what: name, why: `no stable release fixes ${open.map(a => a.id).join(', ')}`});
    }
    if (target) {
      const behind = mine.filter(u => compareSemver(target.version, u.version) > 0);
      for (const [list, majors] of [[plan.bumps, false], [plan.majors, true]] as const) {
        const here = behind.filter(u => (target.version.major > u.version.major) === majors);
        const fixes = open.filter(a => compareSemver(target.version, a.fixed) >= 0 && here.some(u => compareSemver(a.fixed, u.version) > 0)).map(a => a.id);
        if (here.length > 0) list.push({name, target: target.text, in: here.map(u => ({dir: u.dir, version: u.text})), ...(fixes.length > 0 ? {advisories: fixes} : {})});
      }
    }
    const young = all.at(-1)!;
    if (young.ripe > now.getTime() && young !== target && mine.some(u => compareSemver(young.version, u.version) > 0)) {
      plan.held.push({name, version: young.text, until: new Date(young.ripe).toISOString().slice(0, 10)});
    }
  }
  return plan;
}
