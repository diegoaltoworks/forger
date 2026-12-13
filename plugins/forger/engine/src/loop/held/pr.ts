/** Reads what the guard-file hold needs: the project's guard paths and a pull request's changed files. */

import {existsSync, readFileSync} from 'fs';

import {parseSafetyConfig, SAFETY_PATH} from '../../checks';
import {forgerPath} from '../../config';
import type {CommandRunner} from '../../ports';
import {guardFilesTouched} from './files';

/** The project's own `guard_paths`; none when it has no safety file. */
export function projectGuardPaths(projectRoot: string): string[] {
  const file = forgerPath(projectRoot, SAFETY_PATH);
  return existsSync(file) ? (parseSafetyConfig(readFileSync(file, 'utf-8')).guard_paths ?? []) : [];
}

/**
 * The guard files a pull request changes. A pull request whose diff cannot be
 * read is told apart from one that touches nothing: the read throws, and the
 * caller treats it as held.
 */
export function guardFilesOfPr(run: CommandRunner, projectRoot: string, pr: number): string[] {
  const changed = run(`gh pr diff ${pr} --name-only`).split('\n').map(l => l.trim()).filter(l => l !== '');
  return guardFilesTouched(changed, projectGuardPaths(projectRoot));
}
