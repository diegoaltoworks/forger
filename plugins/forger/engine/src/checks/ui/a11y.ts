/**
 * `ui.a11y`: serious and critical axe violations fail. A serious or critical
 * result axe could not decide warns. Mapping axe's output to findings is pure;
 * running axe is the adapter's job.
 */

import type {AuditedPage, AxeViolation, UiInfrastructureError} from '../../ports';
import {routeOf} from '../../ui';
import {WAIVERS_PATH, type Finding} from '../waivers';

export const A11Y_OPINION = 'ui.a11y';
/** Apart from `ui.a11y`, so a waiver that records an answer never silences a violation. */
export const UNDECIDED_OPINION = 'ui.a11y-undecided';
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
    const named = [...elements].slice(0, NAMED_ELEMENTS).join(', ');
    const more = elements.size > NAMED_ELEMENTS ? ` and ${elements.size - NAMED_ELEMENTS} more` : '';
    return {
      file,
      line: 1,
      rule: result.id,
      opinion: UNDECIDED_OPINION,
      detail: `${result.impact}: axe could not decide "${result.help}" for ${named}${more}; look at it, fix what fails, then record the answer as a waiver of ${UNDECIDED_OPINION} for ${file} in ${WAIVERS_PATH}`,
    };
  });
}

/** One line saying what stopped the audit and what to do about it. */
export function unauditedDetail(error: Pick<UiInfrastructureError, 'category' | 'message'>): string {
  // An app's own output follows the first line; `check a11y` prints all of it.
  if (error.category === 'app-not-ready') return `${(error.message.split('\n')[0] ?? '').replace(/:$/, '')}; make \`start\` and \`url\` in .forger/ui.json serve the app, and run \`check a11y\` to see its output`;
  // A browser that cannot start explains itself at length; the command that installs it is on the last line.
  return error.message.replace(/\s*\n[\s\S]*\n\s*|\s*\n\s*/, ' ');
}
