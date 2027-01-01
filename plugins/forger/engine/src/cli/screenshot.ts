import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join} from 'path';

import {applyWaivers, formatViolations, loadWaivers, runA11y, unauditedDetail, type Finding} from '../checks';
import {UiInfrastructureError, type AccessibilityAuditor, type AppServer, type CapturingRunner, type Screenshotter} from '../ports';
import {BEFORE_SCRATCH, UI_PATH, UiConfigError, WireframeError, formatFailures, parseUiConfig, runBefore, runRecording, runScreenshots, wireframePlan} from '../ui';
import type {Command, CommandContext} from './command';
import {forgerPath} from '../config';

async function freePort(): Promise<number> {
  const probe = Bun.serve({port: 0, hostname: '127.0.0.1', fetch: () => new Response('')});
  const port = probe.port as number;
  await probe.stop(true);
  return port;
}

/** Runs `use` on a detached worktree of `ref`; the worktree and the temp folder made for it are removed whatever happens. */
export async function withBaseCheckout<T>(git: CapturingRunner, ref: string, use: (tree: string) => Promise<T>): Promise<T> {
  const scratch = mkdtempSync(join(tmpdir(), 'forger-before-'));
  const tree = join(scratch, 'base');
  try {
    const added = git(`git worktree add --detach "${tree}" ${ref}`);
    if (added.exitCode !== 0) throw new UiConfigError(`cannot check out ${ref} to capture the before images: ${added.stderr.trim()}`);
    return await use(tree);
  } finally {
    git(`git worktree remove --force "${tree}"`);
    rmSync(scratch, {recursive: true, force: true});
  }
}

/** Captures the base branch from a worktree of its own. */
async function beforeAndAfter({execCapture, shellAppServer}: CommandContext['adapters'], config: ReturnType<typeof parseUiConfig>, projectRoot: string, base: string, shooter: Screenshotter) {
  const git = execCapture(projectRoot);
  const remote = git(`git rev-parse --verify --quiet origin/${base}`);
  const ref = remote.exitCode === 0 ? `origin/${base}` : base;
  try {
    return await withBaseCheckout(git, ref, async tree => {
      const files = {
        read: (p: string) => (existsSync(join(projectRoot, p)) ? readFileSync(join(projectRoot, p)) : undefined),
        write: (p: string, bytes: Uint8Array) => {
          mkdirSync(dirname(join(projectRoot, p)), {recursive: true});
          writeFileSync(join(projectRoot, p), bytes);
        },
      };
      return await runBefore(config, projectRoot, shellAppServer(tree), shellAppServer(projectRoot), shooter, files);
    });
  } finally {
    rmSync(join(projectRoot, BEFORE_SCRATCH), {recursive: true, force: true});
  }
}

interface FrameAudit {
  /** False when the environment could not audit; `reason` says why. */
  audited: boolean;
  reason?: string;
  findings: Finding[];
  warnings: Finding[];
}

/** The `check a11y` audit of a captured frame. The images already exist, so an environment that cannot audit is reported, not failed. */
async function auditFrame(config: ReturnType<typeof parseUiConfig>, projectRoot: string, server: AppServer, auditor: AccessibilityAuditor): Promise<FrameAudit> {
  try {
    const {findings, warnings} = await runA11y(config, server, auditor);
    return {audited: true, findings, warnings: applyWaivers(warnings, loadWaivers(projectRoot)).violations};
  } catch (e) {
    if (!(e instanceof UiInfrastructureError)) throw e;
    return {audited: false, reason: unauditedDetail(e), findings: [], warnings: []};
  }
}

/** Exit 1 is a config the project must fix; exit 2 is an environment that cannot capture. */
export const screenshot: Command = {
  name: 'screenshot',
  needs: 'root',
  flags: ['json', 'wireframe', 'capture', 'before'],
  help: `  screenshot [--json] [--before] [--wireframe <ticket>] [--capture <name>]
                   Start the app (ui.start), capture every route and named state x viewport x theme into
                   docs/screenshots/, stop it (exit 2 when Playwright or the app is unavailable). A named state's assertions
                   run on each capture; a failure is named by state, viewport, theme and assertion and exits 1, the images still written.
                   Each locale declared in ui.json multiplies the captures and names the files by locale.
                   --before also captures the base branch in a worktree of its own and writes one side-by-side image
                   (before left, after right) per changed screen under docs/screenshots/compare/
                   --wireframe serves docs/design/ and captures <ticket>/index.html into docs/design/<ticket>/, then runs
                   the check a11y audit on it: a blocking finding exits 1, the images still written; without
                   axe-core it says the frame was not audited
                   --capture runs the scripted interaction declared under "captures" in ui.json and records it
                   as docs/screenshots/<name>.webm, plus a .gif when ffmpeg is installed (exit 2 with how to add it when not)`,
  async run(ctx) {
    const {values, projectRoot} = ctx;
    const fail = (message: string, code: number, infrastructure: boolean): void => {
      ctx.err(values.json ? JSON.stringify({ok: false, infrastructure, error: message}) : message);
      ctx.setExitCode(code);
    };
    const path = forgerPath(projectRoot, UI_PATH);
    if (!existsSync(path)) return fail(`${UI_PATH} not found; install the ui pack with setup`, 1, false);
    try {
      const config = parseUiConfig(readFileSync(path, 'utf-8'));
      const shooter = ctx.adapters.playwrightScreenshotter(projectRoot);
      let report;
      let audit: FrameAudit | undefined;
      if (values.capture !== undefined) {
        if (values.wireframe !== undefined) return fail('--capture and --wireframe cannot be combined', 1, false);
        report = await runRecording(config, values.capture, projectRoot, ctx.adapters.shellAppServer(projectRoot), ctx.adapters.playwrightRecorder(projectRoot), ctx.adapters.ffmpegGifEncoder());
      } else if (values.before) {
        if (values.wireframe !== undefined) return fail('--before and --wireframe cannot be combined', 1, false);
        report = await beforeAndAfter(ctx.adapters, config, projectRoot, ctx.config.base_branch, shooter);
      } else if (values.wireframe === undefined) {
        report = await runScreenshots(config, projectRoot, ctx.adapters.shellAppServer(projectRoot), shooter);
      } else {
        const port = await freePort();
        const plan = wireframePlan(config, values.wireframe, port);
        if (!existsSync(join(projectRoot, plan.root, plan.page))) return fail(`${plan.root}${plan.page} not found; write the wireframe first`, 1, false);
        const server = ctx.adapters.staticAppServer(join(projectRoot, plan.root), port);
        report = await runScreenshots(plan.config, projectRoot, server, shooter, plan.dir);
        audit = await auditFrame(plan.config, projectRoot, server, ctx.adapters.playwrightAuditor(projectRoot));
        if (audit.findings.length > 0) report = {...report, ok: false};
      }
      ctx.out(values.json ? JSON.stringify(audit ? {...report, audit} : report) : report.files.join('\n'));
      if (audit && !values.json) {
        if (!audit.audited) ctx.err(`the frame was not audited: ${audit.reason}`);
        for (const w of audit.warnings) ctx.err(`warning ${w.file}:${w.line}: ${w.opinion}: ${w.rule}: ${w.detail}`);
        if (audit.findings.length > 0) ctx.err(formatViolations(audit.findings, 'a11y'));
      }
      if (!report.ok) {
        if (!values.json && report.failures.length > 0) ctx.err(formatFailures(report.failures));
        ctx.setExitCode(1);
      }
    } catch (e) {
      if (e instanceof UiInfrastructureError) return fail(e.message, 2, true);
      if (e instanceof UiConfigError || e instanceof WireframeError) return fail(e.message, 1, false);
      throw e;
    }
  },
};
