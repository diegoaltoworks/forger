/**
 * `ui.a11y`: serious and critical axe violations fail. A serious or critical
 * result axe could not decide warns, and so does an endless animation under
 * reduced motion (`ui.reduced-motion`). Mapping the browser's output to
 * findings is pure; running the browser is the adapter's job.
 */

import type {AuditedPage, AxeViolation, MotionRead, UiInfrastructureError} from '../../ports';
import {routeOf} from '../../ui';
import {WAIVERS_PATH, type Finding} from '../waivers';

export const A11Y_OPINION = 'ui.a11y';
/** Apart from `ui.a11y`, so a waiver that records an answer never silences a violation. */
export const UNDECIDED_OPINION = 'ui.a11y-undecided';
export const MOTION_OPINION = 'ui.reduced-motion';
const NAMED_ELEMENTS = 5;

const BLOCKING = new Set(['serious', 'critical']);

export function isBlocking(v: AxeViolation): boolean {
  return v.impact !== null && BLOCKING.has(v.impact);
}

export function axeFindings(pages: AuditedPage[], base: string): Finding[] {
  return pages.flatMap(({request, results}) =>
    results.violations.filter(isBlocking).map(
      (v): Finding => ({
        file: routeOf(request.url, base),
        line: 1,
        rule: v.id,
        opinion: A11Y_OPINION,
        detail: `${v.impact}: ${v.help} (${v.nodes.length} element${v.nodes.length === 1 ? '' : 's'}, e.g. ${String(v.nodes[0]?.target?.[0] ?? 'unknown')}; ${request.width}px, ${request.theme})`,
      })
    )
  );
}

/** One warning per route and rule, naming its elements across every viewport and theme. */
export function axeUndecided(pages: AuditedPage[], base: string): Finding[] {
  const open = new Map<string, {file: string; result: AxeViolation; elements: Set<string>}>();
  for (const {request, results} of pages) {
    const file = routeOf(request.url, base);
    for (const result of results.incomplete.filter(isBlocking)) {
      const key = `${file} ${result.id}`;
      const entry = open.get(key) ?? {file, result, elements: new Set<string>()};
      for (const node of result.nodes) entry.elements.add(String(node.target[0] ?? 'unknown'));
      open.set(key, entry);
    }
  }
  return [...open.values()].map(({file, result, elements}): Finding => {
    return {
      file,
      line: 1,
      rule: result.id,
      opinion: UNDECIDED_OPINION,
      detail: `${result.impact}: axe could not decide "${result.help}" for ${nameSome(elements)}; look at it, fix what fails, then record the answer as a waiver of ${UNDECIDED_OPINION} for ${file} in ${WAIVERS_PATH}`,
    };
  });
}

/** One warning per route, naming what never stops across every viewport. */
export function motionFindings(reads: MotionRead[], base: string): Finding[] {
  const moving = new Map<string, Set<string>>();
  for (const {request, animations} of reads) {
    for (const {element, name} of animations.filter(a => a.endless)) {
      const file = routeOf(request.url, base);
      const elements = moving.get(file) ?? new Set<string>();
      moving.set(file, elements.add(name ? `${element} (${name})` : element));
    }
  }
  return [...moving].map(([file, elements]): Finding => ({
    file,
    line: 1,
    rule: 'endless-animation',
    opinion: MOTION_OPINION,
    detail: `still moving under reduced motion: ${nameSome(elements)}; stop it under \`prefers-reduced-motion: reduce\`, or record why it has to move as a waiver of ${MOTION_OPINION} for ${file} in ${WAIVERS_PATH}`,
  }));
}

function nameSome(elements: Set<string>): string {
  const named = [...elements].slice(0, NAMED_ELEMENTS).join(', ');
  return elements.size > NAMED_ELEMENTS ? `${named} and ${elements.size - NAMED_ELEMENTS} more` : named;
}

/** One line saying what stopped the audit and what to do about it. */
export function unauditedDetail(error: Pick<UiInfrastructureError, 'category' | 'message'>): string {
  // An app's own output follows the first line; `check a11y` prints all of it.
  if (error.category === 'app-not-ready') return `${(error.message.split('\n')[0] ?? '').replace(/:$/, '')}; make \`start\` and \`url\` in .forger/ui.json serve the app, and run \`check a11y\` to see its output`;
  // A browser that cannot start explains itself at length; the command that installs it is on the last line.
  return error.message.replace(/\s*\n[\s\S]*\n\s*|\s*\n\s*/, ' ');
}
