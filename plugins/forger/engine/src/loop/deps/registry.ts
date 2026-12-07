/**
 * What the npm registry says about a package, through `npm view`, so the
 * project's own registry and credentials settings apply.
 */

import type {CapturingRunner} from '../../ports';
import type {Published} from './plan';

export function readPublished(capture: CapturingRunner, name: string): Published {
  const {stdout, stderr, exitCode} = capture(`npm view '${name}' versions time dist-tags --json`);
  const fail = (why: string): Error => new Error(`cannot read ${name} from the registry: ${why}`);
  if (exitCode !== 0) throw fail(stderr.trim().split('\n')[0] || `npm exited ${exitCode}`);
  let answer: {versions?: string | string[]; time?: Record<string, string>; 'dist-tags'?: {latest?: string}};
  try {
    answer = JSON.parse(stdout);
  } catch {
    throw fail('the answer is not JSON');
  }
  if (!answer?.versions || !answer.time) throw fail('the answer names no versions or publish times');
  // npm gives a lone version as a string.
  return {versions: [answer.versions].flat(), time: answer.time, latest: answer['dist-tags']?.latest ?? null};
}
