/**
 * Splits a run's time into its phases from the moments the engine saw. No
 * second is counted twice, so the phases never add up to more than the run:
 * `verify` takes its own time first, then `merge`, then `build`, and `checks`
 * has what is left of its span. Pure.
 */

export const PHASES = ['build', 'checks', 'verify', 'merge'] as const;

/** Seconds per phase; a phase the run never reached is absent. */
export type Phases = Partial<Record<(typeof PHASES)[number], number>>;

/** Epoch milliseconds, on the engine's clock. */
export interface VerifyRound {
  from: number;
  to: number;
  pass: boolean;
}

export interface Moments {
  start: number;
  end: number;
  /** When the ticket's branch was first pushed; null when it never was. */
  pushed: number | null;
  /** When the checks of the newest head were seen concluded; null when they never were. */
  checked: number | null;
  verifies: VerifyRound[];
  /** When `merge` merged; null when it did not. */
  merged: number | null;
}

type Span = [number, number];

function without(spans: Span[], taken: Span[]): Span[] {
  return taken.reduce<Span[]>(
    (left, [from, to]) => left.flatMap(([a, b]) => ([[a, Math.min(b, from)], [Math.max(a, to), b]] as Span[]).filter(([x, y]) => y > x)),
    spans
  );
}

export function splitPhases(m: Moments): Phases {
  const within = (t: number) => Math.min(Math.max(t, m.start), m.end);
  const out: Phases = {};
  const taken: Span[] = [];
  const claim = (phase: keyof Phases, spans: Span[]) => {
    let ms = 0;
    for (const [from, to] of spans) {
      for (const [a, b] of without([[within(from), within(to)]], taken)) {
        ms += b - a;
        taken.push([a, b]);
      }
    }
    out[phase] = Math.floor(ms / 1000);
  };

  if (m.verifies.length > 0) claim('verify', m.verifies.map(v => [v.from, v.to]));
  const merged = m.merged;
  const passed = merged === null ? undefined : m.verifies.filter(v => v.pass && v.to <= merged).sort((a, b) => b.to - a.to)[0];
  if (merged !== null && passed) claim('merge', [[passed.to, merged]]);
  // A verify cannot start before a push, so it bounds a push seen late or not at all.
  const built = Math.min(m.pushed ?? m.end, ...m.verifies.map(v => v.from));
  claim('build', [[m.start, built]]);
  if (m.pushed !== null && m.checked !== null) claim('checks', [[built, m.checked]]);
  return out;
}

const LINE = new RegExp(`(${PHASES.join('|')})=(\\d+)`, 'g');

export function phasesLine(p: Phases): string {
  return PHASES.flatMap(name => (p[name] === undefined ? [] : [`${name}=${p[name]}`])).join(' ');
}

export function parsePhasesLine(line: string): Phases {
  return Object.fromEntries([...line.matchAll(LINE)].map(m => [m[1], Number(m[2])]));
}
