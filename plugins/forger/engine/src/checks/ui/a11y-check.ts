/**
 * The I/O half of `check a11y`: serves the app, audits every route at every
 * viewport and theme, and always stops the app. The umbrella `check` runs it
 * too, where an environment that cannot audit is a gap rather than a failure.
 */

import {existsSync, readFileSync} from 'fs';

import {UiInfrastructureError, type AccessibilityAuditor, type AppServer} from '../../ports';
import {UI_PATH, parseUiConfig, planCaptures, type UiConfig} from '../../ui';
import type {Gap} from '../gaps';
import type {Finding} from '../waivers';
import {A11Y_OPINION, MOTION_OPINION, UNDECIDED_OPINION, axeFindings, axeUndecided, motionFindings, unauditedDetail} from './a11y';
import {KEYBOARD_OPINION, TAB_LIMIT, keyboardFindings, walkPages} from './keyboard';
import {forgerPath} from '../../config';

export async function runA11y(config: UiConfig, server: AppServer, auditor: AccessibilityAuditor): Promise<{findings: Finding[]; warnings: Finding[]}> {
  const pages = planCaptures(config).map(c => ({url: c.url, width: c.width, height: c.height, theme: c.theme}));
  try {
    await server.start(config.start);
    await server.waitReady(config.url, config.ready_timeout * 1000);
    const audited = await auditor.audit(pages);
    const walked = keyboardFindings(await auditor.keyboard(walkPages(pages), TAB_LIMIT), config.url);
    const moving = motionFindings(await auditor.motion(walkPages(pages)), config.url);
    return {findings: [...axeFindings(audited, config.url), ...walked], warnings: [...axeUndecided(audited, config.url), ...moving]};
  } finally {
    await server.stop();
  }
}

export interface A11yPorts {
  server: AppServer;
  auditor: AccessibilityAuditor;
}

export async function runA11yCheckOutput(projectRoot: string, ports?: A11yPorts): Promise<{findings: Finding[]; warnings?: Finding[]; gaps: Gap[]; unmeasured?: string[]}> {
  const unaudited = (why: string) => ({findings: [], gaps: [{file: UI_PATH, opinion: A11Y_OPINION, modality: 'SHOULD' as const, detail: why}], unmeasured: [A11Y_OPINION, UNDECIDED_OPINION, KEYBOARD_OPINION, MOTION_OPINION]});
  if (!ports) return unaudited('no browser is available to this run; run `check a11y`');
  const config = loadUiConfig(projectRoot);
  try {
    return {...(await runA11y(config, ports.server, ports.auditor)), gaps: []};
  } catch (e) {
    if (!(e instanceof UiInfrastructureError)) throw e;
    return unaudited(unauditedDetail(e));
  }
}

export function loadUiConfig(projectRoot: string): UiConfig {
  const path = forgerPath(projectRoot, UI_PATH);
  if (!existsSync(path)) throw new Error(`${UI_PATH} not found; the ui pack's config is required`);
  return parseUiConfig(readFileSync(path, 'utf-8'));
}
