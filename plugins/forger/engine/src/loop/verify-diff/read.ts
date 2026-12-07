/**
 * The diff the verifier reads: the pull request's, with generated and binary
 * files summarised by the base branch's `verify.generated` and their sizes.
 */

import {DEFAULT_GENERATED, validateGenerated} from '../../config';
import type {CapturingRunner, CommandRunner} from '../../ports';
import {baseSetting} from './base-setting';
import {summariseDiff, type DiffFile} from './decide';

export interface DiffSource {
  pr: number;
  head: string;
  base: string | undefined;
  /** The config file's path in the repository. */
  configPath: string | undefined;
  /** The loaded config's globs, used only when the base does not track the config file. */
  loaded: string[];
}

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** Globs that cannot be read from the base summarise nothing but binaries, so no file goes unread by mistake. */
function globsOfBase(run: CommandRunner, {base, configPath, loaded}: DiffSource): string[] {
  try {
    const setting = baseSetting(run, base, configPath, 'generated');
    if (!setting.tracked) return loaded;
    const globs = setting.value ?? DEFAULT_GENERATED;
    validateGenerated(globs);
    return globs;
  } catch {
    return [];
  }
}

export function verifierDiff(run: CommandRunner, capture: CapturingRunner, source: DiffSource): {diff: string; summarised: string[]} {
  const diff = run(`gh pr diff ${source.pr}`);
  if (!/^diff --git /m.test(diff)) return {diff, summarised: []};
  let fork: string | null | undefined;
  const forkPoint = (): string | null => {
    if (fork === undefined) {
      const found = source.base ? capture(`git merge-base origin/${source.base} ${source.head}`) : null;
      fork = found?.exitCode === 0 ? found.stdout.trim() || null : null;
    }
    return fork;
  };
  const size = (rev: string | null, path: string): string => {
    const found = rev ? capture(`git cat-file -s ${quote(`${rev}:${path}`)}`) : null;
    return found?.exitCode === 0 ? `${found.stdout.trim()} bytes` : 'unknown';
  };
  return summariseDiff(diff, globsOfBase(run, source), (file: DiffFile) => ({
    before: file.added ? 'none' : size(forkPoint(), file.from),
    after: file.deleted ? 'none' : size(source.head, file.path),
  }));
}
