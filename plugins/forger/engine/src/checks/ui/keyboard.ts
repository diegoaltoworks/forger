/**
 * `ui.keyboard`: what a Tab walk recorded, read as findings. Walking the page
 * is the adapter's job; this is a pure function of what it recorded.
 */

import type {KeyboardWalk} from '../../ports';
import {routeOf} from '../../ui';
import type {Finding} from '../waivers';

export const KEYBOARD_OPINION = 'ui.keyboard';

/** The most Tab presses a walk takes. */
export const TAB_LIMIT = 100;

type Outcome = {kind: 'returned'} | {kind: 'trapped'; at: string} | {kind: 'limit'};

/** How a walk ended: the focus left the controls or came back to where it began, an element took the focus twice without the walk completing a circle, or the presses ran out. */
function outcomeOf(walk: KeyboardWalk): Outcome {
  const seen = new Set<string>();
  for (const [i, stop] of walk.stops.entries()) {
    if (stop.element === 'body') return {kind: 'returned'};
    if (seen.has(stop.element)) return stop.element === walk.stops[0]?.element && i > 1 ? {kind: 'returned'} : {kind: 'trapped', at: stop.element};
    seen.add(stop.element);
  }
  return {kind: 'limit'};
}

export function keyboardFindings(walks: KeyboardWalk[], base: string): Finding[] {
  return walks.flatMap(walk => {
    const where = `${walk.request.width}px`;
    const file = routeOf(walk.request.url, base);
    const finding = (rule: string, detail: string): Finding => ({file, line: 1, rule, opinion: KEYBOARD_OPINION, detail: `${detail} (${where})`});
    const reached = new Set(walk.stops.map(s => s.element));
    const missed = walk.controls.filter(c => !reached.has(c));
    const out = outcomeOf(walk);
    const found: Finding[] = [];
    if (out.kind === 'trapped' && missed.length > 0) {
      found.push(finding('focus-trap', `the focus is trapped at ${out.at}; ${missed.length} control${missed.length === 1 ? '' : 's'} not reached, e.g. ${missed[0]}`));
    } else if (out.kind !== 'limit') {
      for (const c of missed) found.push(finding('unreachable-control', `the Tab key never reaches ${c}`));
    }
    for (const stop of walk.stops) {
      if (stop.element !== 'body' && !stop.showsFocus) found.push(finding('focus-not-visible', `${stop.element} shows no change when it has the focus`));
    }
    return found;
  });
}

/** The pages to walk: each route at each viewport once, whatever its themes, locales and states. */
export function walkPages<T extends {url: string; width: number; height: number}>(pages: T[]): T[] {
  const seen = new Set<string>();
  return pages.filter(p => {
    const key = `${p.url}|${p.width}|${p.height}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
