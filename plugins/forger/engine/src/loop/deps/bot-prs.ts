/**
 * What a dependency bot's pull request proposes, and whether that is covered.
 * Pure. Only a title that names one bump is read, and only for a pull request
 * that touches nothing but manifests and lockfiles: anything else, a grouped
 * bump or another ecosystem, is left alone.
 */

import type {Move} from './plan';
import {compareSemver, parseSemver, type Version} from './version';

export interface OpenPr {
  number: number;
  title: string;
  author: string;
  files: string[];
}

export interface BotBump {
  pr: number;
  name: string;
  /** The version as the title gives it; `5` or `5.1` when it names no more. */
  to: string;
  /** The version it moves from, when the title says. */
  from: string | null;
  /** The package folders the pull request is about; empty when it does not say. */
  dirs: string[];
}

const PREFIX = String.raw`^(?:[\w-]+(?:\([^)]*\))?!?:\s*)?(?:\[security\]\s*)?`;
const VERSION = String.raw`[v^~]?(\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?)`;
const FROM_TO = new RegExp(`${PREFIX}bump (\\S+) from ${VERSION} to ${VERSION}(?: in (/\\S*))?$`, 'i');
const TO = new RegExp(`${PREFIX}update dependency (\\S+) to ${VERSION}(?: \\[security\\])?$`, 'i');

const DEPENDENCY_FILE = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/;

/** The list of files a pull request answers with stops here, so a full one may hide more. */
const FILES_LISTED = 100;

/** A bot is `app/name` to one API and `name[bot]` to another; a plain name stays a person's account. */
const account = (login: string): string => login.toLowerCase().replace(/^app\/(.*?)(\[bot\])?$/, '$1[bot]');

const folder = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.');

export function botBumps(prs: OpenPr[], logins: string[]): BotBump[] {
  const bots = new Set(logins.map(account));
  return prs.flatMap((pr): BotBump[] => {
    if (!bots.has(account(pr.author))) return [];
    if (pr.files.length === 0 || pr.files.length >= FILES_LISTED || !pr.files.every(f => DEPENDENCY_FILE.test(f))) return [];
    const manifests = pr.files.filter(f => /(^|\/)package\.json$/.test(f)).map(folder);
    const full = FROM_TO.exec(pr.title);
    if (full) {
      const [, name = '', from = '', to = '', dir] = full;
      return [{pr: pr.number, name, from, to, dirs: dir === undefined ? manifests : [dir.replace(/^\/|\/$/g, '') || '.']}];
    }
    const short = TO.exec(pr.title);
    if (!short) return [];
    const [, name = '', to = ''] = short;
    return [{pr: pr.number, name, from: null, to, dirs: manifests}];
  });
}

/** A version that names fewer than three parts, with the others filled in. */
function filled(text: string, missing: number): Version | null {
  const exact = parseSemver(text);
  if (exact) return exact;
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  return m ? {major: Number(m[1]), minor: m[2] === undefined ? missing : Number(m[2]), patch: missing, pre: ''} : null;
}

/** The bot bumps a ticket's moves cover: the same dependency, at or below the target. */
export function supersededBy(moves: Move[], bumps: BotBump[]): BotBump[] {
  return bumps.filter(bump => {
    const to = filled(bump.to, 0);
    return moves.some(
      m => m.name === bump.name && to !== null && compareSemver(to, parseSemver(m.target)!) <= 0 && (bump.dirs.length === 0 || m.in.some(u => bump.dirs.includes(u.dir)))
    );
  });
}

/**
 * Whether versions, the lowest each package declares, are at or above what the
 * bump proposes. A title that says `5` may mean any 5.x, so only a higher major
 * covers it. No version to compare is not covered.
 */
export function covers(declaredFloors: (string | null)[], to: string): boolean {
  const proposed = filled(to, Infinity);
  return proposed !== null && declaredFloors.length > 0 && declaredFloors.every(floor => floor !== null && compareSemver(parseSemver(floor)!, proposed) >= 0);
}

/** Whether the bump may cross a major version: a title that gives no start may. */
export function mayBeMajor(bump: BotBump): boolean {
  return bump.from === null || filled(bump.from, 0)?.major !== filled(bump.to, 0)?.major;
}
