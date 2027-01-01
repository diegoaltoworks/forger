/**
 * The guard-file hold: a pull request whose diff touches a file that guards
 * the project (the hook's configuration, the harness settings that install it,
 * the gates, CI, the safety configuration itself) is merged by the owner
 * whatever its ticket's Merge section says, because a worker that could change
 * its own guard in its own pull request would be judged by the change. The
 * list is the defaults every project has plus `guard_paths` in
 * `.forger/safety.json`; a project adds to the defaults and cannot remove them. Pure.
 */

import {globToRegExp} from '../../checks';
import {FORGER_DIR, HOOK_FILES, LEGACY_DIR} from '../../config';

/** Each harness's hook file installs the hook, so it guards it; a project on the older layout keeps its forger files in the same folder. */
export const DEFAULT_GUARD_PATHS = [...new Set([FORGER_DIR, LEGACY_DIR].flatMap(dir => [`${dir}/hooks.json`, `${dir}/workloop.config.json`, `${dir}/safety.json`])), ...Object.values(HOOK_FILES), `${LEGACY_DIR}/settings.local.json`, '.github/workflows/**'];

/** The changed paths that match a guard path: the defaults, then the project's own. */
export function guardFilesTouched(changed: string[], extra: string[] = []): string[] {
  const res = [...DEFAULT_GUARD_PATHS, ...extra].map(globToRegExp);
  return changed.filter(p => res.some(re => re.test(p)));
}

/** Why a pull request is held for the owner; null when it touches no guard file. */
export function guardHoldReason(files: string[], pr: number): string | null {
  return files.length === 0 ? null : `PR #${pr} touches a guard file (${files.join(', ')}): the owner reviews and merges it whatever the ticket says`;
}
