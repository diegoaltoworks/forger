import {appendFileSync, existsSync, mkdirSync, readFileSync, rmSync} from 'fs';
import {dirname, join} from 'path';

import type {Criterion} from '../verdict';
import {keptFor, type KeptJudgement} from './judgements';

/** Beside the verdict records, which the hook keeps a worker out of; one file per head, so a new head has none. */
export function judgementsFile(verdictsDir: string, pr: number, head: string): string {
  return join(verdictsDir, `pr-${pr}-${head}.judgements.jsonl`);
}

export function keepJudgement(file: string, kept: KeptJudgement): void {
  mkdirSync(dirname(file), {recursive: true});
  appendFileSync(file, JSON.stringify(kept) + '\n');
}

export function readKept(file: string, criteria: Criterion[]): KeptJudgement[] {
  return existsSync(file) ? keptFor(criteria, readFileSync(file, 'utf-8')) : [];
}

export function dropKept(file: string): void {
  rmSync(file, {force: true});
}
