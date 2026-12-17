/**
 * `check hooks`: the boundaries a worker is only asked to respect are enforced
 * by the harness hook. A project fails when its policy is missing or broken,
 * when it drops one of the default rules (a waiver on `base.worker-hooks`
 * records who approved that), or when the harness's settings do not run the
 * hook or run it through a line that fails open. Pure over the texts handed in.
 */

import {droppedRules, HOOKS_POLICY_PATH, parseHookPolicy} from '../../hooks';
import type {Finding} from '../waivers';

export const WORKER_HOOKS_OPINION = 'base.worker-hooks';

export interface HookSettings {
  path: string;
  installed: boolean;
  /** False when the settings run the hook through a line that lets a call through when the hook cannot run. */
  failsClosed?: boolean;
  /** True when the settings name `FORGER_PLUGIN_ROOT` with no fallback, so a session the engine did not start runs a path with no folder in it. */
  bareVariable?: boolean;
  /** The plugin folder the line resolves to in this session when `bin/work.ts` is not in it. */
  missingEngine?: string | undefined;
}

export function hookFindings(policyText: string | null, settings: HookSettings | null): Finding[] {
  const finding = (file: string, rule: string, detail: string): Finding => ({file, line: 1, rule, opinion: WORKER_HOOKS_OPINION, detail});
  const out: Finding[] = [];
  if (policyText === null) {
    out.push(finding(HOOKS_POLICY_PATH, 'policy-missing', 'no hook policy; run setup to install the default'));
  } else {
    try {
      for (const rule of droppedRules(parseHookPolicy(policyText))) out.push(finding(HOOKS_POLICY_PATH, 'default-dropped', `drops the default rule ${rule}`));
    } catch (e) {
      out.push(finding(HOOKS_POLICY_PATH, 'policy-invalid', (e as Error).message));
    }
  }
  if (settings && !settings.installed) out.push(finding(settings.path, 'hook-missing', "the harness's settings do not run `work.ts hook`; run setup"));
  if (settings?.installed && settings.failsClosed === false) {
    out.push(finding(settings.path, 'hook-fails-open', 'the hook line lets a call go through when the hook cannot run; run `setup --upgrade` and commit the changed settings file'));
  }
  if (settings?.installed && settings.bareVariable) {
    out.push(finding(settings.path, 'hook-no-fallback', 'the hook line names FORGER_PLUGIN_ROOT with no fallback, so it fails in a session the engine did not start; run `setup --upgrade` and commit the changed settings file'));
  }
  if (settings?.installed && settings.missingEngine !== undefined) {
    out.push(finding(settings.path, 'hook-engine-missing', `the hook line resolves to ${settings.missingEngine}, which holds no bin/work.ts; set FORGER_PLUGIN_ROOT to the engine's plugin folder or install the engine`));
  }
  return out;
}
