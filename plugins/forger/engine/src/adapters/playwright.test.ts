import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';
import {deflateSync} from 'zlib';

import {UiInfrastructureError} from '../ports';
import {AXE_HINT, PLAYWRIGHT_HINT, ffmpegGifEncoder, loadAxeSource, loadPlaywright, playwrightAuditor, playwrightRecorder, playwrightScreenshotter, visibleClip} from './playwright';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});

describe('the Playwright adapter', () => {
  test('a project without Playwright is told how to add it, as an infrastructure error', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    try {
      loadPlaywright(root);
      throw new Error('expected a throw');
    } catch (e) {
      expect(e).toBeInstanceOf(UiInfrastructureError);
      expect((e as UiInfrastructureError).category).toBe('playwright-missing');
      expect((e as Error).message).toBe(PLAYWRIGHT_HINT);
    }
  });

  test('drives one context per shot with its viewport and colour scheme, and always closes the browser', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const log: string[] = [];
    const fake = {
      chromium: {
        async launch() {
          return {
            async newContext(o: {viewport: {width: number; height: number}; colorScheme: string}) {
              log.push(`context ${o.viewport.width}x${o.viewport.height} ${o.colorScheme}`);
              return {
                async newPage() {
                  return {
                    async goto(url: string) {
                      log.push(`goto ${url}`);
                    },
                    async screenshot(o: {path: string}) {
                      log.push(`shot ${o.path}`);
                      throw new Error('disk full');
                    },
                    on() {},
                    async addScriptTag() {},
                    async evaluate() {},
                  };
                },
                async close() {
                  log.push('close context');
                },
              };
            },
            async close() {
              log.push('close browser');
            },
          };
        },
      },
    };
    const shooter = playwrightScreenshotter(root, () => fake);
    const file = join(root, 'docs', 'screenshots', 'a.png');
    await expect(shooter.capture([{url: 'http://x/', width: 10, height: 20, theme: 'dark', file}])).rejects.toThrow('disk full');
    expect(log).toEqual(['context 10x20 dark', 'goto http://x/', `shot ${file}`, 'close context', 'close browser']);
  });

  test('runs the steps of a state in order after the page loads and before the capture', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const log: string[] = [];
    const page = {
      async goto(url: string) { log.push(`goto ${url}`); },
      async screenshot(o: {path: string}) { log.push(`shot ${o.path}`); },
      on() {},
      async addScriptTag() {},
      async evaluate() {},
      async waitForSelector(s: string) { log.push(`wait ${s}`); },
      async click(s: string) { log.push(`click ${s}`); },
      async tap(s: string) { log.push(`tap ${s}`); },
      async fill(s: string, v: string) { log.push(`fill ${s}=${v}`); },
      async waitForTimeout(ms: number) { log.push(`pause ${ms}`); },
      keyboard: {async press(k: string) { log.push(`key ${k}`); }},
    };
    const fake = {chromium: {async launch() {
      return {
        async newContext() { return {async newPage() { return page; }, async close() {}}; },
        async close() {},
      };
    }}};
    const file = join(root, 'docs', 'screenshots', 'a.png');
    await playwrightScreenshotter(root, () => fake).capture([
      {url: 'http://x/list?f=1', width: 1, height: 1, theme: 'light', steps: [{click: '#f'}, {fill: {selector: '#q', value: 'a'}}, {wait: '.row'}], file},
    ]);
    expect(log).toEqual(['goto http://x/list?f=1', 'click #f', 'fill #q=a', 'wait .row', `shot ${file}`]);
  });

  test('a shot with a locale and dir opens the context in that locale and sets dir on the page root', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const log: string[] = [];
    const page = {
      async goto() { log.push('goto'); },
      async screenshot() { log.push('shot'); },
      on() {},
      async addScriptTag() {},
      async evaluate(e: string) { log.push(`eval ${e}`); },
    };
    const fake = {chromium: {async launch() {
      return {
        async newContext(o: {locale?: string}) { log.push(`locale ${o.locale}`); return {async newPage() { return page; }, async close() {}}; },
        async close() {},
      };
    }}};
    await playwrightScreenshotter(root, () => fake).capture([{url: 'http://x/', width: 1, height: 1, theme: 'light', locale: 'ar', dir: 'rtl', file: join(root, 'a.png')}]);
    expect(log).toEqual(['locale ar', 'goto', 'eval document.documentElement.dir = "rtl"', 'shot']);
  });

  test('an error that is not a missing module is rethrown, not reported as a missing install', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    writeFileSync(join(root, 'package.json'), '{}');
    for (const name of ['playwright', 'axe-core']) {
      mkdirSync(join(root, 'node_modules', name), {recursive: true});
      writeFileSync(join(root, 'node_modules', name, 'index.js'), "throw new Error('broken install');");
    }
    expect(() => loadPlaywright(root)).toThrow('broken install');
    expect(() => loadAxeSource(root)).toThrow('broken install');
  });

  test('a browser that cannot start is an infrastructure error naming the install command', async () => {
    const fake = {chromium: {async launch(): Promise<never> { throw new Error('no chromium'); }}};
    const error = await playwrightAuditor('/unused', () => fake, () => 'AXE').keyboard([], 1).catch(e => e);
    expect(error).toBeInstanceOf(UiInfrastructureError);
    expect((error as UiInfrastructureError).category).toBe('playwright-missing');
    expect((error as Error).message).toContain('no chromium');
    expect((error as Error).message).toContain('bunx playwright install chromium');
  });

  function walkFake(reads: Array<{path: string; prevPath: string | null; prevShows: boolean | null}>, log: string[]) {
    let next = 0;
    return {
      chromium: {
        async launch() {
          return {
            async newContext(o: {viewport: {width: number; height: number}; colorScheme: string}) {
              log.push(`context ${o.viewport.width}x${o.viewport.height} ${o.colorScheme}`);
              return {
                async newPage() {
                  return {
                    async goto(url: string) {
                      log.push(`goto ${url}`);
                    },
                    async screenshot() {},
                    on() {},
                    async addScriptTag() {},
                    async evaluate(expression: string) {
                      if (expression.includes('querySelectorAll')) return ['a#one', 'button#ok'];
                      if (expression.includes('__forgerFocus')) return reads[Math.min(next++, reads.length - 1)];
                      return undefined;
                    },
                    keyboard: {
                      async press(k: string) {
                        log.push(`key ${k}`);
                      },
                    },
                  };
                },
                async close() {
                  log.push('close context');
                },
              };
            },
            async close() {
              log.push('close browser');
            },
          };
        },
      },
    };
  }

  const WALK_REQUEST = {url: 'http://x/a', route: '/a', theme: 'light', width: 10, height: 20} as unknown as Parameters<ReturnType<typeof playwrightAuditor>['keyboard']>[0][number];

  test('the keyboard walk presses Tab, records each stop, credits the look of the element that let go, and ends on a repeat', async () => {
    const log: string[] = [];
    const fake = walkFake(
      [
        {path: 'a#one', prevPath: null, prevShows: null},
        {path: 'button#ok', prevPath: 'a#one', prevShows: false},
        {path: 'a#one', prevPath: 'button#ok', prevShows: true},
      ],
      log
    );
    const walks = await playwrightAuditor('/unused', () => fake, () => 'AXE').keyboard([WALK_REQUEST], 10);
    expect(walks).toHaveLength(1);
    expect(walks[0]?.controls).toEqual(['a#one', 'button#ok']);
    expect(walks[0]?.limit).toBe(10);
    expect(walks[0]?.stops).toEqual([
      {element: 'a#one', showsFocus: false},
      {element: 'button#ok', showsFocus: true},
      {element: 'a#one', showsFocus: true},
    ]);
    expect(log).toEqual(['context 10x20 light', 'goto http://x/a', 'key Tab', 'key Tab', 'key Tab', 'close context', 'close browser']);
  });

  test('the keyboard walk ends when focus falls back to the body, and at its limit', async () => {
    const toBody = walkFake([{path: 'a#one', prevPath: null, prevShows: null}, {path: 'body', prevPath: 'a#one', prevShows: true}], []);
    const ended = await playwrightAuditor('/unused', () => toBody, () => 'AXE').keyboard([WALK_REQUEST], 10);
    expect(ended[0]?.stops.map(s => s.element)).toEqual(['a#one', 'body']);

    const endless = walkFake([{path: 'a#one', prevPath: null, prevShows: null}, {path: 'a#two', prevPath: 'a#one', prevShows: true}, {path: 'a#three', prevPath: 'a#two', prevShows: true}], []);
    const capped = await playwrightAuditor('/unused', () => endless, () => 'AXE').keyboard([WALK_REQUEST], 2);
    expect(capped[0]?.stops.map(s => s.element)).toEqual(['a#one', 'a#two']);
  });

  test('the keyboard walk closes the browser when a page fails to load', async () => {
    const log: string[] = [];
    const fake = walkFake([], log);
    const launch = fake.chromium.launch;
    fake.chromium.launch = async () => {
      const browser = await launch();
      const open = browser.newContext;
      browser.newContext = async o => {
        const context = await open(o);
        const page = context.newPage;
        context.newPage = async () => ({...(await page()), goto: async () => { throw new Error('unreachable'); }});
        return context;
      };
      return browser;
    };
    await expect(playwrightAuditor('/unused', () => fake, () => 'AXE').keyboard([WALK_REQUEST], 3)).rejects.toThrow('unreachable');
    expect(log).toEqual(['context 10x20 light', 'close context', 'close browser']);
  });

  test('a project without axe-core is told how to add it', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    try {
      loadAxeSource(root);
      throw new Error('expected a throw');
    } catch (e) {
      expect((e as UiInfrastructureError).category).toBe('axe-missing');
      expect((e as Error).message).toBe(AXE_HINT);
    }
  });

  test('the auditor injects axe into each page, returns its results and closes everything', async () => {
    const log: string[] = [];
    const results = {violations: [{id: 'color-contrast', impact: 'serious' as const, help: 'h', nodes: []}], incomplete: []};
    const fake = {
      chromium: {
        async launch() {
          return {
            async newContext(o: {viewport: {width: number; height: number}; colorScheme: string}) {
              log.push(`context ${o.viewport.width}x${o.viewport.height} ${o.colorScheme}`);
              return {
                async newPage() {
                  return {
                    async goto(url: string) {
                      log.push(`goto ${url}`);
                    },
                    async screenshot() {},
                    on() {},
                    async addScriptTag(o: {content: string}) {
                      log.push(`inject ${o.content}`);
                    },
                    async evaluate(expression: string) {
                      log.push(`eval ${expression}`);
                      return results;
                    },
                  };
                },
                async close() {
                  log.push('close context');
                },
              };
            },
            async close() {
              log.push('close browser');
            },
          };
        },
      },
    };
    const request = {url: 'http://x/a', width: 10, height: 20, theme: 'light' as const};
    const audited = await playwrightAuditor('/unused', () => fake, () => 'AXE').audit([request]);
    expect(audited).toEqual([{request, results}]);
    expect(log).toEqual(['context 10x20 light', 'goto http://x/a', 'inject AXE', 'eval axe.run({"rules":{"target-size":{"enabled":true}}})', 'close context', 'close browser']);
  });

  function recordingFake(log: string[], opts: {slowStep?: boolean; noVideo?: boolean; failClick?: boolean; failSecondClose?: boolean} = {}) {
    let closes = 0;
    return {
      chromium: {
        async launch() {
          return {
            async newContext(o: {viewport: {width: number; height: number}; colorScheme: string; hasTouch?: boolean; recordVideo?: {dir: string; size: {width: number; height: number}}}) {
              log.push(`context ${o.viewport.width}x${o.viewport.height} touch=${o.hasTouch} video=${o.recordVideo?.size.width}x${o.recordVideo?.size.height}`);
              return {
                async newPage() {
                  return {
                    async goto(url: string) {
                      log.push(`goto ${url}`);
                    },
                    async screenshot() {},
                    on() {},
                    async addScriptTag() {},
                    async evaluate() {},
                    async waitForSelector(s: string) {
                      log.push(`wait ${s}`);
                    },
                    async click(s: string) {
                      log.push(`click ${s}`);
                      if (opts.failClick) throw new Error('no such element');
                    },
                    async tap(s: string) {
                      log.push(`tap ${s}`);
                    },
                    async waitForTimeout(ms: number) {
                      log.push(`pause ${ms}`);
                      if (opts.slowStep) await new Promise(r => setTimeout(r, 5000));
                    },
                    keyboard: {
                      async press(k: string) {
                        log.push(`key ${k}`);
                      },
                    },
                    video: () => (opts.noVideo ? null : {async saveAs(path: string) { log.push(`save ${path}`); }}),
                  };
                },
                async close() {
                  log.push('close context');
                  if (opts.failSecondClose && ++closes > 1) throw new Error('context already closed');
                },
              };
            },
            async close() {
              log.push('close browser');
            },
          };
        },
      },
    };
  }

  test('a step that fails ends the recording with its error, and the browser is still closed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const log: string[] = [];
    const rec = playwrightRecorder(root, () => recordingFake(log, {failClick: true}));
    await expect(rec.record({url: 'http://x/', width: 1, height: 1, maxSeconds: 5, steps: [{click: '#a'}], file: join(root, 'a.webm')})).rejects.toThrow('no such element');
    expect(log.at(-1)).toBe('close browser');
  });

  test('a context that is already closed when the recorder closes it again does not hide the recording', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const log: string[] = [];
    const file = join(root, 'a.webm');
    await playwrightRecorder(root, () => recordingFake(log, {failSecondClose: true})).record({url: 'http://x/', width: 1, height: 1, maxSeconds: 5, steps: [], file});
    expect(log).toContain(`save ${file}`);
    expect(log.at(-1)).toBe('close browser');
  });

  test('the recorder plays each step in order on a video-recording context, saves the video after the context closes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const log: string[] = [];
    const file = join(root, 'docs', 'screenshots', 'play.webm');
    await playwrightRecorder(root, () => recordingFake(log)).record({
      url: 'http://x/g',
      width: 10,
      height: 20,
      maxSeconds: 5,
      steps: [{wait: '#a'}, {click: '#a'}, {key: 'Space'}, {tap: '#b'}, {pause: 100}],
      file,
    });
    expect(log).toEqual(['context 10x20 touch=true video=10x20', 'goto http://x/g', 'wait #a', 'click #a', 'key Space', 'tap #b', 'pause 100', 'close context', `save ${file}`, 'close context', 'close browser']);
  });

  test('a script that outruns its maximum fails and still closes the browser', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const log: string[] = [];
    const rec = playwrightRecorder(root, () => recordingFake(log, {slowStep: true}));
    await expect(rec.record({url: 'http://x/', width: 1, height: 1, maxSeconds: 0.05, steps: [{pause: 10}], file: join(root, 'a.webm')})).rejects.toThrow('maximum of 0.05 seconds');
    expect(log.at(-1)).toBe('close browser');
    expect(log.some(l => l.startsWith('save'))).toBe(false);
  });

  test('a context that recorded no video is an error', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const rec = playwrightRecorder(root, () => recordingFake([], {noVideo: true}));
    await expect(rec.record({url: 'http://x/', width: 1, height: 1, maxSeconds: 5, steps: [{pause: 1}], file: join(root, 'a.webm')})).rejects.toThrow('recorded no video');
  });

  test('the gif encoder reports a missing ffmpeg as false, success as true and a failing run as an error', async () => {
    expect(await ffmpegGifEncoder('forger-no-such-ffmpeg').encode('a.webm', 'a.gif')).toBe(false);
    expect(await ffmpegGifEncoder('true').encode('a.webm', 'a.gif')).toBe(true);
    await expect(ffmpegGifEncoder('false').encode('a.webm', 'a.gif')).rejects.toThrow('ffmpeg failed');
  });

  test('a failing ffmpeg run carries what ffmpeg said on stderr', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const bin = join(root, 'ffmpeg');
    writeFileSync(bin, '#!/bin/sh\necho "bad codec" >&2\nexit 2\n', {mode: 0o755});
    await expect(ffmpegGifEncoder(bin).encode('a.webm', 'a.gif')).rejects.toThrow('ffmpeg failed (2): bad codec');
  });
});

describe('probing a page for assertions', () => {
  const sand = (): Uint8Array => {
    // 2x2 RGB PNG, every pixel (214, 160, 90)
    const row = [0, ...[214, 160, 90, 214, 160, 90]];
    const head = Buffer.alloc(13);
    head.writeUInt32BE(2, 0);
    head.writeUInt32BE(2, 4);
    head.set([8, 2, 0, 0, 0], 8);
    const chunk = (type: string, body: Uint8Array): Buffer => {
      const out = Buffer.alloc(12 + body.length);
      out.writeUInt32BE(body.length, 0);
      out.write(type, 4, 'ascii');
      out.set(body, 8);
      return out;
    };
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.from([...row, ...row]))), chunk('IEND', new Uint8Array())]);
  };

  test('visibleClip keeps the on-screen part of a box and refuses one that is off screen', () => {
    expect(visibleClip({x: -5.5, y: 10.2, width: 50, height: 400}, 100, 300)).toEqual({x: 0, y: 10, width: 45, height: 290});
    expect(visibleClip({x: 0, y: 320, width: 50, height: 40}, 100, 300)).toBeNull();
  });

  test('a shot with a probe resolves a page model of console errors, boxes and sampled pixels; one without resolves nothing for it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const handlers: Record<string, (arg: never) => void> = {};
    const clips: unknown[] = [];
    const fake = {
      chromium: {
        async launch() {
          return {
            async newContext() {
              return {
                async newPage() {
                  return {
                    on(event: string, h: (arg: never) => void) {
                      handlers[event] = h;
                    },
                    async goto() {
                      (handlers.console as (m: unknown) => void)({type: () => 'error', text: () => 'boom'});
                      (handlers.console as (m: unknown) => void)({type: () => 'log', text: () => 'fine'});
                      (handlers.pageerror as (e: unknown) => void)(new Error('uncaught'));
                    },
                    async screenshot(o: {clip?: unknown}) {
                      clips.push(o.clip);
                      return sand();
                    },
                    async addScriptTag() {},
                    async evaluate() {
                      return [{box: {x: 0, y: 0, width: 40, height: 20}, visible: true}, null];
                    },
                  };
                },
                async close() {},
              };
            },
            async close() {},
          };
        },
      },
    };
    const pages = await playwrightScreenshotter(root, () => fake as never).capture([
      {url: 'http://x/', width: 100, height: 100, theme: 'light', probe: {boxes: ['#a', '#b'], pixels: ['#a']}},
      {url: 'http://x/', width: 100, height: 100, theme: 'light'},
    ]);
    expect(pages).toHaveLength(2);
    expect(pages?.[0]).toEqual({
      viewport: {width: 100, height: 100},
      console: ['boom', 'uncaught'],
      elements: {
        '#a': {found: true, visible: true, box: {x: 0, y: 0, width: 40, height: 20}, pixels: [[214, 160, 90], [214, 160, 90], [214, 160, 90], [214, 160, 90]]},
        '#b': {found: false, visible: false, box: null, pixels: []},
      },
    });
    expect(pages?.[1]).toBeUndefined();
    expect(clips).toEqual([{x: 0, y: 0, width: 40, height: 20}]);
  });
});

describe('the Playwright adapter measuring text', () => {
  test('a fit shot evaluates the measuring script with the selector, scale and text, and returns its answer as the page model', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const expressions: string[] = [];
    const fake = {
      chromium: {
        async launch() {
          return {
            async newContext() {
              return {
                async newPage() {
                  return {
                    async goto() {},
                    async screenshot() {},
                    on() {},
                    async addScriptTag() {},
                    async evaluate(expression: string) {
                      expressions.push(expression);
                      return [{textWidth: 120, availableWidth: 100, wraps: true, clipped: false}];
                    },
                  };
                },
                async close() {},
              };
            },
            async close() {},
          };
        },
      },
    };
    const pages = await playwrightScreenshotter(root, () => fake as never).capture([
      {url: 'http://x', width: 390, height: 800, theme: 'light', fit: {selector: '.title', scale: 2, text: 'long label'}},
    ]);
    expect(expressions[0]).toContain('".title", 2, "long label"');
    expect(pages?.[0]?.fits).toEqual([{textWidth: 120, availableWidth: 100, wraps: true, clipped: false}]);
  });
});

describe('the Playwright adapter probing text scales', () => {
  test('a probe that asks for fits returns what the scaled script reads', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-pw-'));
    dirs.push(root);
    const page = {async goto() {}, async screenshot() {}, on() {}, async addScriptTag() {}, async evaluate() { return []; }};
    const context = {async newPage() { return page; }, async close() {}};
    const browser = {async newContext() { return context; }, async close() {}};
    const pages = await playwrightScreenshotter(root, () => ({chromium: {async launch() { return browser; }}}) as never).capture([
      {url: 'http://x', width: 100, height: 100, theme: 'light', probe: {boxes: [], pixels: [], fits: {selectors: ['#a'], scales: [2]}}},
    ]);
    expect(pages?.[0]?.scaled).toEqual([]);
  });
});
