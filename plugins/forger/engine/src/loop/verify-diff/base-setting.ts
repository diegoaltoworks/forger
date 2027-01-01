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

export interface VerifyCommands {
  gates: string | undefined;
  setup: string | null;
}

/**
 * The gates and the setup command as the base branch's config has them; `loaded`
 * only when the base tracks no config file. A base config that cannot be read
 * gives neither: falling back could take them from the pull request's own copy.
 */
export function baseCommands(run: CommandRunner, base: string | undefined, configPath: string | undefined, loaded: VerifyCommands, warn?: (message: string) => void): VerifyCommands {
  try {
    const setup = baseSetting(run, base, configPath, 'setup');
    if (!setup.tracked) return loaded;
    const {gates} = JSON.parse(run(`git show origin/${base}:${configPath}`)) as {gates?: unknown};
    return {gates: typeof gates === 'string' ? gates : undefined, setup: typeof setup.value === 'string' ? setup.value : null};
  } catch (e) {
    warn?.(`verify: the config on origin/${base} could not be read, so no gates or setup command is taken from it: ${(e as Error).message}`);
    return {gates: undefined, setup: null};
  }
}
