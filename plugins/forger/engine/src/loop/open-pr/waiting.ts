/**
 * A run that ends with its pull request pushed, open and not failing left the
 * work done and waiting for `verify`: the next pick finishes it before any
 * worker. It is not a failure and does not count towards the halt. Pure.
 */

import type {PrFact} from '../pr-checks';

export function waitingForVerify(pushed: boolean, merged: boolean, pr: PrFact | null): string | null {
  if (merged || !pushed || pr === null || pr.state !== 'OPEN' || pr.checks === 'failure') return null;
  return `PR #${pr.number} is pushed and open with checks ${pr.checks}; the engine verifies and merges it before the next worker`;
}
