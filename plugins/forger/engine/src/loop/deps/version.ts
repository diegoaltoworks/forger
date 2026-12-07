/** The part of semantic versioning the dependency plan needs. Pure. */

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** The pre-release tag without its dash; empty for a stable version. */
  pre: string;
}

const EXACT = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(text: string): Version | null {
  const m = EXACT.exec(text);
  return m ? {major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? ''} : null;
}

function comparePre(a: string, b: string): number {
  if (a === b) return 0;
  if (a === '') return 1;
  if (b === '') return -1;
  return a.localeCompare(b, 'en', {numeric: true});
}

export function compareSemver(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch || comparePre(a.pre, b.pre);
}

const LOWER = /^(?:\^|~>?|>=|>|=)?v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?/;

/** The lowest version a declared range names, or null when it names none (`*`, a tag, only an upper bound). */
export function rangeFloor(range: string): string | null {
  const floors = range.split('||').flatMap(alternative => {
    const lower = alternative.trim().replace(/(\^|~>?|[<>]=?|=)\s+/g, '$1').split(/\s+/).find(t => !t.startsWith('<'));
    const m = lower === undefined ? null : LOWER.exec(lower);
    if (!m) return [];
    const part = (p: string | undefined): string => (p !== undefined && /^\d+$/.test(p) ? p : '0');
    return [`${m[1]}.${part(m[2])}.${part(m[3])}${m[4] ? `-${m[4]}` : ''}`];
  });
  return floors.sort((a, b) => compareSemver(parseSemver(a)!, parseSemver(b)!))[0] ?? null;
}
