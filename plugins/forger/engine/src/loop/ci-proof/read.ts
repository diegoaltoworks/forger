/**
 * What the proof is decided from, read through the injected runner: the base
 * branch's `verify.ci_proves` and the checks of the head being verified.
 */

import {validateCiProves, type CiProof} from '../../config';
import type {CommandRunner} from '../../ports';
import {baseSetting} from '../verify-diff';
import {withoutVerifyStatus} from '../verify-status';
import {proofFor, provenBy, type Proven} from './decide';
import type {Criterion} from '../verdict';

export interface ProofSource {
  pr: number;
  /** The head being verified; checks read at any other head prove nothing. */
  head: string;
  base: string | undefined;
  /** The config file's path in the repository. */
  configPath: string | undefined;
  /** The loaded config's entries, used only when the base does not track the config file. */
  loaded: CiProof[];
}

function proofsOfBase(run: CommandRunner, {base, configPath, loaded}: ProofSource): CiProof[] {
  try {
    const setting = baseSetting(run, base, configPath, 'ci_proves');
    if (!setting.tracked) return loaded;
    const proofs = setting.value ?? [];
    validateCiProves(proofs);
    return proofs;
  } catch {
    return [];
  }
}

/** The criteria taken from the checks; whatever cannot be read leaves them to be run. */
export function takenFromChecks(run: CommandRunner, source: ProofSource, criteria: Criterion[]): Proven[] {
  const proofs = proofsOfBase(run, source);
  if (!criteria.some(c => proofFor(c, proofs))) return [];
  try {
    const view = JSON.parse(run(`gh pr view ${source.pr} --json headRefOid,statusCheckRollup`)) as {headRefOid?: string; statusCheckRollup?: unknown};
    if (view.headRefOid !== source.head) return [];
    return provenBy(criteria, proofs, withoutVerifyStatus(view.statusCheckRollup));
  } catch {
    return [];
  }
}
