/**
 * The real `Screenshotter`, over the project's own Playwright. Forger does not
 * depend on Playwright: it resolves it from the project being captured, and a
 * project without it gets the command that adds it.
 */

import {spawn} from 'child_process';
import {mkdirSync, mkdtempSync, rmSync} from 'fs';
import {createRequire} from 'module';
import {tmpdir} from 'os';
import {dirname, join} from 'path';

import {decodePng, samplePixels} from '../ui';
import {UiInfrastructureError, type AccessibilityAuditor, type AuditRequest, type AuditedPage, type AxeResults, type Box, type CaptureStep, type ElementFit, type ElementModel, type FitRequest, type GifEncoder, type KeyboardWalk, type FocusStop, type MotionRead, type RunningAnimation, type PageModel, type Probe, type Recorder, type RecordRequest, type ScaledFit, type Screenshotter, type ShotRequest} from '../ports';

export const PLAYWRIGHT_HINT = 'Playwright is not installed in this project; add it with `bun add -d playwright && bunx playwright install chromium`';

interface PlaywrightPage {
  goto(url: string, opts: {waitUntil: 'networkidle'}): Promise<unknown>;
  screenshot(opts: {path?: string; fullPage?: boolean; clip?: Box; type?: 'png'}): Promise<unknown>;
  on(event: 'console', handler: (message: {type(): string; text(): string}) => void): void;
  on(event: 'pageerror', handler: (error: Error) => void): void;
  addScriptTag(opts: {content: string}): Promise<unknown>;
  evaluate(expression: string): Promise<unknown>;
}
/** What the recorder drives, on the same page object the screenshotter gets. */
interface RecordingPage extends PlaywrightPage {
  waitForSelector(selector: string): Promise<unknown>;
  click(selector: string): Promise<unknown>;
  tap(selector: string): Promise<unknown>;
  fill(selector: string, value: string): Promise<unknown>;
  waitForTimeout(ms: number): Promise<unknown>;
  keyboard: {press(key: string): Promise<unknown>};
  video?(): {saveAs(path: string): Promise<unknown>} | null;
}
interface PlaywrightContext {
  newPage(): Promise<PlaywrightPage>;
  close(): Promise<void>;
}
interface PlaywrightBrowser {
  newContext(opts: {viewport: {width: number; height: number}; colorScheme: 'light' | 'dark'; reducedMotion?: 'reduce'; locale?: string; hasTouch?: boolean; recordVideo?: {dir: string; size: {width: number; height: number}}}): Promise<PlaywrightContext>;
  close(): Promise<void>;
}
interface PlaywrightModule {
  chromium: {launch(): Promise<PlaywrightBrowser>};
}

export function loadPlaywright(projectRoot: string): PlaywrightModule {
  try {
    return createRequire(join(projectRoot, 'package.json'))('playwright') as PlaywrightModule;
  } catch (e) {
    const code = (e as {code?: string}).code;
    if (code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND') throw new UiInfrastructureError('playwright-missing', PLAYWRIGHT_HINT);
    throw e;
  }
}

export const AXE_HINT = 'axe-core is not installed in this project; add it with `bun add -d axe-core`';

/** The axe-core script the project has installed, to inject into a page. */
export function loadAxeSource(projectRoot: string): string {
  try {
    return (createRequire(join(projectRoot, 'package.json'))('axe-core') as {source: string}).source;
  } catch (e) {
    const code = (e as {code?: string}).code;
    if (code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND') throw new UiInfrastructureError('axe-missing', AXE_HINT);
    throw e;
  }
}

async function launch(chromium: PlaywrightModule['chromium']): Promise<PlaywrightBrowser> {
  try {
    return await chromium.launch();
  } catch (e) {
    throw new UiInfrastructureError('playwright-missing', `Playwright could not start a browser (${(e as Error).message}); run \`bunx playwright install chromium\``);
  }
}

/** axe leaves the WCAG 2.2 tap target rule off unless a run asks for it. */
const AXE_RUN = `axe.run(${JSON.stringify({rules: {'target-size': {enabled: true}}})})`;

/** Time for a script to start what it animates after the network goes quiet. */
const MOTION_SETTLE_MS = 500;

/** Stops the page's transitions so a focus look is read at rest rather than mid-fade. */
const FREEZE_MOTION = `(() => { const s = document.createElement('style'); s.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }'; document.head.appendChild(s); })()`;

export function playwrightAuditor(
  projectRoot: string,
  load: (root: string) => PlaywrightModule = loadPlaywright,
  axeSource: (root: string) => string = loadAxeSource
): AccessibilityAuditor {
  return {
    async audit(requests: AuditRequest[]): Promise<AuditedPage[]> {
      const {chromium} = load(projectRoot);
      const source = axeSource(projectRoot);
      const browser = await launch(chromium);
      const audited: AuditedPage[] = [];
      try {
        for (const request of requests) {
          const context = await browser.newContext({viewport: {width: request.width, height: request.height}, colorScheme: request.theme});
          try {
            const page = await context.newPage();
            await page.goto(request.url, {waitUntil: 'networkidle'});
            await page.addScriptTag({content: source});
            audited.push({request, results: (await page.evaluate(AXE_RUN)) as AxeResults});
          } finally {
            await context.close();
          }
        }
      } finally {
        await browser.close();
      }
      return audited;
    },
    async keyboard(requests: AuditRequest[], limit: number): Promise<KeyboardWalk[]> {
      const {chromium} = load(projectRoot);
      const browser = await launch(chromium);
      const walks: KeyboardWalk[] = [];
      try {
        for (const request of requests) {
          const context = await browser.newContext({viewport: {width: request.width, height: request.height}, colorScheme: request.theme});
          try {
            const page = (await context.newPage()) as RecordingPage;
            await page.goto(request.url, {waitUntil: 'networkidle'});
            await page.evaluate(FREEZE_MOTION);
            const controls = (await page.evaluate(`(${READ_CONTROLS})(${PATH_FN})`)) as string[];
            const stops: FocusStop[] = [];
            const seen = new Set<string>();
            for (let i = 0; i < limit; i++) {
              await page.keyboard.press('Tab');
              const read = (await page.evaluate(`(${READ_FOCUS})(${PATH_FN})`)) as {path: string; prevPath: string | null; prevShows: boolean | null};
              const last = stops[stops.length - 1];
              if (last !== undefined && read.prevPath === last.element && read.prevShows !== null) last.showsFocus = read.prevShows;
              const repeat = seen.has(read.path);
              stops.push({element: read.path, showsFocus: true});
              if (repeat || read.path === 'body') break;
              seen.add(read.path);
            }
            walks.push({request, stops, controls, limit});
          } finally {
            await context.close();
          }
        }
      } finally {
        await browser.close();
      }
      return walks;
    },
    async motion(requests: AuditRequest[]): Promise<MotionRead[]> {
      const {chromium} = load(projectRoot);
      const browser = await launch(chromium);
      const reads: MotionRead[] = [];
      try {
        for (const request of requests) {
          const context = await browser.newContext({viewport: {width: request.width, height: request.height}, colorScheme: request.theme, reducedMotion: 'reduce'});
          try {
            const page = (await context.newPage()) as RecordingPage;
            await page.goto(request.url, {waitUntil: 'networkidle'});
            await page.waitForTimeout(MOTION_SETTLE_MS);
            reads.push({request, animations: (await page.evaluate(`(${READ_ANIMATIONS})(${PATH_FN})`)) as RunningAnimation[]});
          } finally {
            await context.close();
          }
        }
      } finally {
        await browser.close();
      }
      return reads;
    },
  };
}

/** Evaluated in the page: a stable selector path for an element. */
const PATH_FN = `function(e) {
  if (e === document.body || e === document.documentElement || !e) return 'body';
  const parts = [];
  for (let n = e; n && n !== document.body; n = n.parentElement) {
    let part = n.tagName.toLowerCase();
    if (n.id) { parts.unshift(part + '#' + n.id); break; }
    const same = n.parentElement ? Array.from(n.parentElement.children).filter(c => c.tagName === n.tagName) : [];
    if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(n) + 1) + ')';
    parts.unshift(part);
  }
  return parts.join(' > ');
}`;

/** The CSS and Web Animations still playing; a canvas or a script that moves styles by itself is not among them. */
const READ_ANIMATIONS = `(pathOf) => document.getAnimations()
  .filter(a => a.playState === 'running' && a.effect && a.effect.target)
  .map(a => ({
    element: pathOf(a.effect.target) + (a.effect.pseudoElement || ''),
    name: a.animationName || a.transitionProperty || a.id || '',
    endless: a.effect.getComputedTiming().endTime === Infinity,
  }))`;

/** The controls a pointer can use, and what the Tab key can reach. */
const READ_CONTROLS = `(pathOf) => {
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [tabindex], [contenteditable=true]';
  return Array.from(document.querySelectorAll(sel)).filter(e => {
    if (e.disabled || e.getAttribute('aria-disabled') === 'true' || e.closest('[inert]')) return false;
    if (e.tabIndex < 0) return false;
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  }).map(pathOf);
}`;

/**
 * Reads the focused element and, now that it has let go, the look of the one
 * that held the focus before. Transitions are off so a look is read at rest.
 */
const READ_FOCUS = `(pathOf) => {
  const look = e => {
    const cs = getComputedStyle(e);
    return JSON.stringify([cs.outlineStyle === 'none' ? 'none' : cs.outlineWidth + cs.outlineColor, cs.boxShadow, cs.borderTopColor, cs.borderTopWidth, cs.backgroundColor, cs.color, cs.textDecorationLine, cs.transform, cs.filter]);
  };
  const e = document.activeElement;
  const on = e && e !== document.body && e !== document.documentElement;
  const path = on ? pathOf(e) : 'body';
  const prev = window.__forgerFocus || null;
  const moved = prev !== null && prev.path !== path && prev.el.isConnected;
  const prevShows = moved ? prev.look !== look(prev.el) : null;
  const prevPath = prev === null ? null : prev.path;
  window.__forgerFocus = on ? {el: e, path, look: look(e)} : null;
  return {path, prevPath, prevShows};
}`;

/** Evaluated in the page: the box and visibility of each selector, null when nothing matches. */
const READ_BOXES = `(selectors) => selectors.map(sel => {
  let e = null;
  try { e = document.querySelector(sel); } catch (err) { return null; }
  if (!e) return null;
  const r = e.getBoundingClientRect();
  const cs = getComputedStyle(e);
  const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0 && r.width > 0 && r.height > 0;
  return {box: {x: r.x, y: r.y, width: r.width, height: r.height}, visible};
})`;

/** The part of a box that lies on screen, rounded outward to whole pixels; null when none does. */
export function visibleClip(box: Box, width: number, height: number): Box | null {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const right = Math.min(width, Math.ceil(box.x + box.width));
  const bottom = Math.min(height, Math.ceil(box.y + box.height));
  return right > x && bottom > y ? {x, y, width: right - x, height: bottom - y} : null;
}

/**
 * Evaluated in the page: the width each matched element's text wants on one
 * line (measured with wrapping off, then restored) against its content width.
 * Wrapping is read from the line boxes of the text as laid out. Text is clipped
 * when a box hides part of it, across or down, or when it spills past the sides.
 */
const READ_FITS = `(selector, scale, text) => {
  document.documentElement.style.fontSize = (scale * 100) + '%';
  let nodes = [];
  try { nodes = Array.from(document.querySelectorAll(selector)); } catch (err) { return []; }
  return nodes.map(el => {
    if (text !== null) el.textContent = text;
    const range = document.createRange();
    range.selectNodeContents(el);
    const tops = new Set(Array.from(range.getClientRects()).map(r => Math.round(r.top)));
    const cs = getComputedStyle(el);
    const content = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const before = el.style.whiteSpace;
    el.style.whiteSpace = 'nowrap';
    const textWidth = range.getBoundingClientRect().width;
    el.style.whiteSpace = before;
    const wraps = tops.size > 1;
    const hidden = cs.overflowX !== 'visible' || cs.textOverflow === 'ellipsis';
    const box = el.getBoundingClientRect();
    const laid = range.getBoundingClientRect();
    const spills = el.clientWidth > 0 && laid.width > 0 && (laid.left < box.left - 1 || laid.right > box.right + 1);
    const cutBelow = (cs.overflowY === 'hidden' || cs.overflowY === 'clip') && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1;
    const clipped = (!wraps && textWidth > content + 0.5 && hidden) || (el.scrollWidth > el.clientWidth + 0.5 && hidden) || spills || cutBelow;
    const shown = el.getClientRects().length > 0 && cs.visibility !== 'hidden';
    return {textWidth: Math.round(textWidth * 10) / 10, availableWidth: Math.round(content * 10) / 10, wraps, clipped, shown};
  });
}`;

/**
 * Evaluated in the page: every selector's fit, and how far the page scrolls
 * sideways, at each text scale. Transitions are off so a size is read at rest,
 * and the page is put back so a later image shows it as loaded.
 */
const READ_SCALED = `(selectors, scales) => {
  const read = ${READ_FITS};
  const root = document.documentElement;
  const before = root.style.fontSize;
  const still = document.createElement('style');
  still.textContent = '*, *::before, *::after { transition: none !important; }';
  document.head.appendChild(still);
  const out = scales.map(scale => {
    root.style.fontSize = (scale * 100) + '%';
    const fits = Object.fromEntries(selectors.map(s => [s, read(s, scale, null)]));
    const locked = [root, document.body].some(e => ['hidden', 'clip'].includes(getComputedStyle(e).overflowX));
    return {scale, sideways: locked ? 0 : Math.max(0, root.scrollWidth - root.clientWidth), fits};
  });
  root.style.fontSize = before;
  still.remove();
  return out;
}`;

async function fitPage(page: PlaywrightPage, fit: FitRequest): Promise<ElementFit[]> {
  return (await page.evaluate(`(${READ_FITS})(${JSON.stringify(fit.selector)}, ${fit.scale}, ${JSON.stringify(fit.text ?? null)})`)) as ElementFit[];
}

async function probePage(page: PlaywrightPage, probe: Probe, width: number, height: number, lines: string[]): Promise<PageModel> {
  const read = (await page.evaluate(`(${READ_BOXES})(${JSON.stringify(probe.boxes)})`)) as Array<{box: Box; visible: boolean} | null>;
  const elements: Record<string, ElementModel> = {};
  for (const [i, selector] of probe.boxes.entries()) {
    const found = read[i] ?? null;
    const model: ElementModel = found === null ? {found: false, visible: false, box: null, pixels: []} : {found: true, visible: found.visible, box: found.box, pixels: []};
    const clip = found !== null && found.visible && probe.pixels.includes(selector) ? visibleClip(found.box, width, height) : null;
    if (clip !== null) model.pixels = samplePixels(decodePng((await page.screenshot({clip, type: 'png'})) as Uint8Array));
    elements[selector] = model;
  }
  const model: PageModel = {viewport: {width, height}, console: lines, elements};
  if (probe.fits !== undefined) {
    model.scaled = (await page.evaluate(`(${READ_SCALED})(${JSON.stringify(probe.fits.selectors)}, ${JSON.stringify(probe.fits.scales)})`)) as ScaledFit[];
  }
  return model;
}

export function playwrightScreenshotter(projectRoot: string, load: (root: string) => PlaywrightModule = loadPlaywright): Screenshotter {
  return {
    async capture(shots: ShotRequest[]) {
      const {chromium} = load(projectRoot);
      const browser = await launch(chromium);
      const pages: Array<PageModel | undefined> = [];
      try {
        for (const shot of shots) {
          if (shot.file !== undefined) mkdirSync(dirname(shot.file), {recursive: true});
          const context = await browser.newContext({viewport: {width: shot.width, height: shot.height}, colorScheme: shot.theme, ...(shot.locale !== undefined ? {locale: shot.locale} : {})});
          try {
            const page = await context.newPage();
            const lines: string[] = [];
            page.on('console', (m: {type(): string; text(): string}) => {
              if (m.type() === 'error') lines.push(m.text());
            });
            page.on('pageerror', (e: Error) => lines.push(e.message));
            await page.goto(shot.url, {waitUntil: 'networkidle'});
            if (shot.dir !== undefined) await page.evaluate(`document.documentElement.dir = ${JSON.stringify(shot.dir)}`);
            for (const step of shot.steps ?? []) await perform(page as RecordingPage, step);
            if (shot.fit !== undefined) pages.push({viewport: {width: shot.width, height: shot.height}, console: lines, elements: {}, fits: await fitPage(page, shot.fit)});
            else if (shot.probe !== undefined) pages.push(await probePage(page, shot.probe, shot.width, shot.height, lines));
            else pages.push(undefined);
            if (shot.file !== undefined) await page.screenshot({path: shot.file, fullPage: true});
          } finally {
            await context.close();
          }
        }
      } finally {
        await browser.close();
      }
      return pages;
    },
  };
}

async function perform(page: RecordingPage, step: CaptureStep): Promise<void> {
  if ('wait' in step) await page.waitForSelector(step.wait);
  else if ('key' in step) await page.keyboard.press(step.key);
  else if ('click' in step) await page.click(step.click);
  else if ('tap' in step) await page.tap(step.tap);
  else if ('fill' in step) await page.fill(step.fill.selector, step.fill.value);
  else await page.waitForTimeout(step.pause);
}

/**
 * Plays the steps on a page whose context records video. The recording is the
 * evidence, so a script that outruns its maximum fails rather than ships a
 * truncated or endless clip.
 */
export function playwrightRecorder(projectRoot: string, load: (root: string) => PlaywrightModule = loadPlaywright): Recorder {
  return {
    async record(request: RecordRequest) {
      const {chromium} = load(projectRoot);
      const browser = await launch(chromium);
      const scratch = mkdtempSync(join(tmpdir(), 'forger-video-'));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const size = {width: request.width, height: request.height};
        const context = await browser.newContext({viewport: size, colorScheme: 'light', hasTouch: true, recordVideo: {dir: scratch, size}});
        try {
          const page = (await context.newPage()) as RecordingPage;
          const script = (async () => {
            await page.goto(request.url, {waitUntil: 'networkidle'});
            for (const step of request.steps) await perform(page, step);
          })();
          const limit = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`the capture ran past its maximum of ${request.maxSeconds} seconds`)), request.maxSeconds * 1000);
          });
          script.catch(() => {});
          await Promise.race([script, limit]);
          const video = page.video?.();
          await context.close();
          if (video === undefined || video === null) throw new Error('Playwright recorded no video');
          mkdirSync(dirname(request.file), {recursive: true});
          await video.saveAs(request.file);
        } finally {
          await context.close().catch(() => {});
        }
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        await browser.close();
        rmSync(scratch, {recursive: true, force: true});
      }
    },
  };
}

/** GIF conversion through the project machine's own ffmpeg; its absence is reported, not thrown. */
export function ffmpegGifEncoder(bin = 'ffmpeg'): GifEncoder {
  return {
    encode(video, gif) {
      return new Promise((resolve, reject) => {
        const child = spawn(bin, ['-y', '-loglevel', 'error', '-i', video, '-vf', 'fps=12,scale=iw:-1:flags=lanczos', gif], {stdio: ['ignore', 'ignore', 'pipe']});
        let err = '';
        child.stderr.on('data', d => (err += String(d)));
        child.on('error', e => ((e as {code?: string}).code === 'ENOENT' ? resolve(false) : reject(e)));
        child.on('close', code => (code === 0 ? resolve(true) : reject(new Error(`ffmpeg failed (${code}): ${err.trim()}`))));
      });
    },
  };
}
