/** The answer of `deps.advisory_command`: the advisories that affect the project. */

import type {CapturingRunner} from '../../ports';
import type {Advisory} from './plan';
import {parseSemver} from './version';

/** An id goes into ticket text, so nothing in it may break out of a line. */
const ID = /^[\w.:/-]+$/;

export function readAdvisories(capture: CapturingRunner, command: string): Advisory[] {
  const {stdout, stderr, exitCode} = capture(command);
  const fail = (why: string): Error => new Error(`cannot read the advisories from deps.advisory_command: ${why}`);
  // Audit tools exit non-zero when they find something, so the answer decides and not the exit status.
  let answer: unknown;
  try {
    answer = JSON.parse(stdout);
  } catch {
    throw fail(stderr.trim().split('\n')[0] || `the answer is not JSON (exit ${exitCode})`);
  }
  if (!Array.isArray(answer)) throw fail('the answer is not a list');
  return answer.map((entry: Partial<Record<keyof Advisory, unknown>> | null) => {
    const {id, package: name, fixed} = entry ?? {};
    if (typeof id !== 'string' || !ID.test(id) || typeof name !== 'string' || typeof fixed !== 'string' || !parseSemver(fixed)) {
      throw fail(`each entry names an id, a package and the first fixed version, got ${JSON.stringify(entry)}`);
    }
    return {id, package: name, fixed};
  });
}
