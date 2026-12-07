/**
 * A `verify.<key>` as the base branch's config has it. A pull request that
 * changes the config would otherwise say for itself how it is verified.
 */

import type {CommandRunner} from '../../ports';

/** `tracked` is false when there is no base or the base holds no config file; throws when it cannot be read. */
export function baseSetting(run: CommandRunner, base: string | undefined, configPath: string | undefined, key: string): {tracked: boolean; value?: unknown} {
  if (!base || !configPath) return {tracked: false};
  if (run(`git ls-tree --name-only origin/${base} -- ${configPath}`).trim() === '') return {tracked: false};
  const config = JSON.parse(run(`git show origin/${base}:${configPath}`)) as {verify?: Record<string, unknown>};
  return {tracked: true, value: config.verify?.[key]};
}
