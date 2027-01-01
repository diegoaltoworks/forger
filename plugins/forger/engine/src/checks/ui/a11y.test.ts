import {describe, expect, test} from 'bun:test';

import {playwrightAuditor} from '../../adapters';
import type {AuditedPage, AxeViolation} from '../../ports';
import {applyWaivers, type Waiver} from '../waivers';
import {axeFindings, axeUndecided, isBlocking, motionFindings} from './a11y';

/** Trimmed from a real axe-core run: contrast fails seriously, a landmark rule is only moderate. */
const RECORDED: AxeViolation[] = [
  {id: 'color-contrast', impact: 'serious', help: 'Elements must meet minimum color contrast ratio thresholds', nodes: [{target: ['.cta']}, {target: ['.foot']}]},
  {id: 'region', impact: 'moderate', help: 'All page content should be contained by landmarks', nodes: [{target: ['p']}]},
  {id: 'image-alt', impact: 'critical', help: 'Images must have alternate text', nodes: [{target: ['img.hero']}]},
  {id: 'tabindex', impact: 'minor', help: 'Elements should not have tabindex greater than zero', nodes: [{target: ['a']}]},
];
const page = (url: string, violations: AxeViolation[], width = 390, incomplete: AxeViolation[] = []): AuditedPage => ({request: {url, width, height: 800, theme: 'light'}, results: {violations, incomplete}});

const CONTRAST: AxeViolation = {id: 'color-contrast', impact: 'serious', help: 'Elements must meet minimum color contrast ratio thresholds', nodes: [{target: ['.hero h1']}]};

describe('axeFindings', () => {
  test('only serious and critical violations become findings', () => {
    const findings = axeFindings([page('http://app/about', RECORDED)], 'http://app');
    expect(findings.map(f => f.rule)).toEqual(['color-contrast', 'image-alt']);
    expect(findings[0]).toMatchObject({file: '/about', line: 1, opinion: 'ui.a11y'});
    expect(findings[0]?.detail).toContain('2 elements');
    expect(findings[0]?.detail).toContain('.cta');
    expect(findings[0]?.detail).toContain('390px, light');
    expect(findings[1]?.detail).toContain('1 element,');
  });
  test('a clean page, and a page with only minor issues, pass', () => {
    expect(axeFindings([page('http://app/', []), page('http://app/', [...RECORDED.slice(1, 2), ...RECORDED.slice(3, 4)])], 'http://app')).toEqual([]);
  });
  test('the root route is named /', () => {
    expect(axeFindings([page('http://app', RECORDED.slice(0, 1))], 'http://app')[0]?.file).toBe('/');
  });
  test('an unknown impact does not block', () => {
    expect(isBlocking({id: 'x', impact: null, help: '', nodes: []})).toBe(false);
  });
});

/** A browser whose axe reports a small tap target only when the run turns the rule on, as axe-core does. */
function browserWithSmallTarget() {
  const target: AxeViolation = {id: 'target-size', impact: 'serious', help: 'All touch targets must be 24px large, or leave sufficient space', nodes: [{target: ['a.tiny']}]};
  const page = {
    async goto() {},
    async screenshot() {},
    on() {},
    async addScriptTag() {},
    async evaluate(expression: string) {
      const on = expression.includes('"target-size":{"enabled":true}');
      return {violations: on ? [target] : [], incomplete: []};
    },
  };
  return {chromium: {launch: async () => ({newContext: async () => ({newPage: async () => page, close: async () => {}}), close: async () => {}})}};
}

describe('target size', () => {
  test('a tap target under 24 px is a finding', async () => {
    const audited = await playwrightAuditor('/unused', browserWithSmallTarget, () => 'AXE').audit([{url: 'http://app/', width: 390, height: 800, theme: 'light'}]);
    expect(axeFindings(audited, 'http://app')).toMatchObject([{file: '/', rule: 'target-size', opinion: 'ui.a11y'}]);
  });
});

describe('axeUndecided', () => {
  test('an undecided contrast result is a warning, not a pass', () => {
    const pages = [page('http://app/about', [], 390, [CONTRAST])];
    expect(axeFindings(pages, 'http://app')).toEqual([]);
    const [warning, ...rest] = axeUndecided(pages, 'http://app');
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({file: '/about', line: 1, rule: 'color-contrast', opinion: 'ui.a11y-undecided'});
    expect(warning?.detail).toContain('.hero h1');
    expect(warning?.detail).toContain('.forger/waivers.json');
  });
  test('a waived undecided result is silent', () => {
    const waiver: Waiver = {opinion: 'ui.a11y-undecided', path: '/about', reason: 'read over the gradient by eye', approved_by: 'owner'};
    const outcome = applyWaivers(axeUndecided([page('http://app/about', [], 390, [CONTRAST])], 'http://app'), [waiver]);
    expect(outcome.violations).toEqual([]);
    expect(outcome.waived).toHaveLength(1);
    const real = axeFindings([page('http://app/about', [CONTRAST])], 'http://app');
    expect(applyWaivers(real, [waiver]).violations).toHaveLength(1);
  });
  test('one warning per route and rule names each element once across viewports', () => {
    const more: AxeViolation = {...CONTRAST, nodes: Array.from({length: 7}, (_, i) => ({target: [`.n${i}`]}))};
    const warnings = axeUndecided([page('http://app/', [], 390, [CONTRAST]), page('http://app/', [], 1280, [CONTRAST, more]), page('http://app/b', [], 390, [CONTRAST])], 'http://app');
    expect(warnings.map(w => w.file)).toEqual(['/', '/b']);
    expect(warnings[0]?.detail).toContain('.hero h1, .n0');
    expect(warnings[0]?.detail).toContain('and 3 more');
  });
  test('a moderate or minor undecided result is not reported', () => {
    expect(axeUndecided([page('http://app/', [], 390, RECORDED.filter(v => !isBlocking(v)))], 'http://app')).toEqual([]);
  });
});

/** A browser on a page with one animation that ignores the setting; the adapter's in-page script reads it. */
function browserWithAnimation(endTime: number) {
  const opened: Array<string | undefined> = [];
  const body = {tagName: 'BODY'};
  const target = {tagName: 'DIV', id: 'spinner', parentElement: body};
  const document = {
    body,
    documentElement: {tagName: 'HTML'},
    getAnimations: () => [{playState: 'running', animationName: 'spin', effect: {target, getComputedTiming: () => ({endTime})}}],
  };
  const page = {
    async goto() {},
    async waitForTimeout() {},
    async evaluate(expression: string) {
      return new Function('document', `return ${expression}`)(document);
    },
  };
  const load = () => ({
    chromium: {
      launch: async () => ({
        newContext: async (opts: {reducedMotion?: string}) => {
          opened.push(opts.reducedMotion);
          return {newPage: async () => page as never, close: async () => {}};
        },
        close: async () => {},
      }),
    },
  });
  return {opened, auditor: playwrightAuditor('/unused', load as never)};
}

const MOTION_PAGES = [{url: 'http://app/about', width: 390, height: 800, theme: 'light' as const}];

describe('motion under reduced motion', () => {
  test('an endless animation under reduced motion is a warning', async () => {
    const {opened, auditor} = browserWithAnimation(Infinity);
    const [warning, ...rest] = motionFindings(await auditor.motion(MOTION_PAGES), 'http://app');
    expect(opened).toEqual(['reduce']);
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({file: '/about', line: 1, rule: 'endless-animation', opinion: 'ui.reduced-motion'});
    expect(warning?.detail).toContain('div#spinner (spin)');
  });
  test('an animation that ends is no finding', async () => {
    const {auditor} = browserWithAnimation(2000);
    expect(motionFindings(await auditor.motion(MOTION_PAGES), 'http://app')).toEqual([]);
  });
  test('one warning per route names each element once across viewports', () => {
    const request = {url: 'http://app/', width: 390, height: 800, theme: 'light' as const};
    const animations = [{element: 'p::after', name: '', endless: true}];
    const warnings = motionFindings([{request, animations}, {request: {...request, width: 1280}, animations}], 'http://app');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.detail).toContain('reduced motion: p::after; ');
  });
});
