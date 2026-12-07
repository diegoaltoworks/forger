/**
 * Which criteria the head's checks already prove, by the project's `verify.ci_proves`. Pure.
 */

import type {CiProof} from '../../config';
import {normalizeCommand} from '../evidence-check';
import {successfulChecks} from '../pr-checks';
import type {CheckedEntry, Criterion} from '../verdict';

/** The whole criterion: anything said beyond "it succeeds" is something a check's result does not show. */
const SUCCEEDS = /^\s*`([^`]+)`\s+(?:exits\s+(?:with\s+(?:code\s+|status\s+)?)?(?:0|zero)|passes|succeeds)\s*\.?\s*$/i;

const form = (command: string): string => JSON.stringify(normalizeCommand(command));

/** The entry whose command the criterion says succeeds; null when the criterion says anything else. */
export function proofFor(criterion: Criterion, proofs: CiProof[]): CiProof | null {
  const command = criterion.ui ? undefined : SUCCEEDS.exec(criterion.text)?.[1];
  if (command === undefined) return null;
  return proofs.find(p => form(p.command) === form(command)) ?? null;
}

export interface Proven {
  criterion: Criterion;
  checks: string[];
  entry: CheckedEntry;
}

/** The criteria whose named checks all succeeded in the rollup of the head. */
export function provenBy(criteria: Criterion[], proofs: CiProof[], rollup: unknown): Proven[] {
  const passed = successfulChecks(rollup);
  return criteria.flatMap(criterion => {
    const proof = proofFor(criterion, proofs);
    if (!proof || !proof.checks.every(n => passed.has(n))) return [];
    const evidence = proof.checks.map(n => ({kind: 'ci' as const, ref: `${n}: passed`}));
    return [{criterion, checks: proof.checks, entry: {criterion: criterion.id, verdict: 'met' as const, evidence}}];
  });
}
