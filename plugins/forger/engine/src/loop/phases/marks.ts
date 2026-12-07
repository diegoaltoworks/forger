/**
 * What `verify` and `merge` leave for the engine: they run as their own
 * processes inside a worker's run, so each appends when it ran to a file named
 * by the run's iteration.
 */

import {appendFileSync, existsSync, mkdirSync, readFileSync, rmSync} from 'fs';
import {join} from 'path';

import type {VerifyRound} from './split';

export type Mark = {step: 'verify-start'; at: number} | ({step: 'verify'} & VerifyRound) | {step: 'merge'; at: number};

export function marksFile(outputDir: string, iteration: number): string {
  return join(outputDir, `phases-${iteration}.jsonl`);
}

/** The commands a run sent through `run-logged`, kept after the verifier's copy is gone. */
export function runCommandsFile(outputDir: string, iteration: number): string {
  return join(outputDir, `commands-${iteration}.jsonl`);
}

export function appendMark(outputDir: string, iteration: number, mark: Mark): void {
  mkdirSync(outputDir, {recursive: true});
  appendFileSync(marksFile(outputDir, iteration), `${JSON.stringify(mark)}\n`);
}

export function clearMarks(outputDir: string, iteration: number): void {
  rmSync(marksFile(outputDir, iteration), {force: true});
  rmSync(runCommandsFile(outputDir, iteration), {force: true});
}

export function readMarks(outputDir: string, iteration: number): {verifies: VerifyRound[]; merged: number | null} {
  const file = marksFile(outputDir, iteration);
  const verifies: VerifyRound[] = [];
  const open = new Set<number>();
  let merged: number | null = null;
  for (const line of existsSync(file) ? readFileSync(file, 'utf-8').split('\n') : []) {
    try {
      const mark = JSON.parse(line) as Mark;
      if (mark.step === 'verify-start') open.add(mark.at);
      else if (mark.step === 'verify') {
        open.delete(mark.from);
        verifies.push({from: mark.from, to: mark.to, pass: mark.pass});
      } else if (mark.step === 'merge') merged ??= mark.at;
    } catch {
      // An empty or torn line is not a mark.
    }
  }
  // A `verify` the deadline ended wrote no end: it ran until the run did.
  for (const from of open) verifies.push({from, to: Number.POSITIVE_INFINITY, pass: false});
  return {verifies, merged};
}
