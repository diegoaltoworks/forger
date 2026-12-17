/** Reads the hook policy and the harness's settings and hands them to the rules. */

import {existsSync, readFileSync} from 'fs';
import {homedir} from 'os';
import {join} from 'path';

import {BARE_PLUGIN_ROOT, HOOKS_POLICY_PATH} from '../../hooks';
import type {Harness} from '../../ports';
import type {Finding} from '../waivers';
import {hookFindings} from './hooks';

function read(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf-8') : null;
}

const FALLBACK = /\$\{FORGER_PLUGIN_ROOT:-([^}]*)\}/;

/** The plugin folder the settings' line runs in this session, or null when it names none; the engine's own variable wins over the line's fallback. */
function resolvedFolder(text: string, projectRoot: string, env: Record<string, string | undefined>, home: string): string | null {
  if (env.FORGER_PLUGIN_ROOT) return env.FORGER_PLUGIN_ROOT;
  const fallback = FALLBACK.exec(text)?.[1];
  if (fallback === undefined) return null;
  return fallback.replace(/\$\{?HOME\}?/g, home).replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, projectRoot);
}

/** A harness with no hooks forger can install has no settings to check. */
export function runHooksCheck(projectRoot: string, harness?: Harness, env: Record<string, string | undefined> = process.env, home: string = homedir()): Finding[] {
  const hooks = harness?.hooks ?? null;
  const text = hooks ? read(join(projectRoot, hooks.path)) : null;
  const installed = hooks ? hooks.installed(text) : false;
  const folder = installed && text !== null ? resolvedFolder(text, projectRoot, env, home) : null;
  const settings = hooks
    ? {
        path: hooks.path,
        installed,
        failsClosed: hooks.failsClosed(text),
        bareVariable: text !== null && BARE_PLUGIN_ROOT.test(text.replace(/\\"/g, '"')),
        missingEngine: folder !== null && !existsSync(join(folder, 'bin', 'work.ts')) ? folder : undefined,
      }
    : null;
  return hookFindings(read(join(projectRoot, HOOKS_POLICY_PATH)), settings);
}
