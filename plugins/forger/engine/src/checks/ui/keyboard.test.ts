import {describe, expect, test} from 'bun:test';

import type {FocusStop, KeyboardWalk} from '../../ports';
import {keyboardFindings, walkPages} from './keyboard';

const BASE = 'http://app.test';
const walk = (stops: Array<string | [string, boolean]>, controls: string[]): KeyboardWalk => ({
  request: {url: `${BASE}/settings`, width: 360, height: 640, theme: 'light'},
  stops: stops.map((s): FocusStop => (typeof s === 'string' ? {element: s, showsFocus: true} : {element: s[0], showsFocus: s[1]})),
  controls,
  limit: 100,
});

describe('keyboardFindings', () => {
  test('a focus trap is a finding that names the route and the element', () => {
    const f = keyboardFindings([walk(['a#one', 'button#ok', 'button#ok'], ['a#one', 'button#ok', 'a#late'])], BASE);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({file: '/settings', rule: 'focus-trap', opinion: 'ui.keyboard'});
    expect(f[0]?.detail).toContain('button#ok');
    expect(f[0]?.detail).toContain('a#late');
  });

  test('a control the Tab key never reaches is a finding', () => {
    const f = keyboardFindings([walk(['a#one', 'body'], ['a#one', 'div:nth-of-type(2)'])], BASE);
    expect(f.map(x => x.rule)).toEqual(['unreachable-control']);
    expect(f[0]?.detail).toContain('div:nth-of-type(2)');
  });

  test('a focused element with no visible change is a finding', () => {
    const f = keyboardFindings([walk(['a#one', ['button#flat', false], 'body'], ['a#one', 'button#flat'])], BASE);
    expect(f.map(x => x.rule)).toEqual(['focus-not-visible']);
    expect(f[0]?.detail).toContain('button#flat');
  });

  test('a page whose focus visits every control and returns has no finding', () => {
    expect(keyboardFindings([walk(['a#one', 'button#ok', 'body'], ['a#one', 'button#ok'])], BASE)).toEqual([]);
    expect(keyboardFindings([walk(['a#one', 'button#ok', 'a#one'], ['a#one', 'button#ok'])], BASE)).toEqual([]);
  });

  test('a walk that ran out of presses does not blame the controls it did not get to', () => {
    expect(keyboardFindings([walk(['a#one', 'a#two'], ['a#one', 'a#two', 'a#three'])], BASE)).toEqual([]);
  });
});

describe('walkPages', () => {
  test('walks a route once per viewport whatever the themes', () => {
    const p = (width: number, theme: string) => ({url: `${BASE}/`, width, height: 600, theme});
    expect(walkPages([p(360, 'light'), p(360, 'dark'), p(1280, 'light')])).toHaveLength(2);
  });
});
