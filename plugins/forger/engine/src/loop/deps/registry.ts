/**
 * What the npm registry says about a package, through `npm view`, so the
 * project's own registry and credentials settings apply.
 */

import type {CapturingRunner} from '../../ports';
import type {Published} from './plan';

/** Only an address with nothing that could break out of a ticket's text. */
const LINK = /^https?:\/\/[^\s`"'<>()[\]]+$/;

/** Where a package's release notes are, from what the registry names: the releases page of a GitHub repository, else the home page. Null when it gives neither. */
export function readNotesLink(capture: CapturingRunner, name: string): string | null {
  const {stdout, exitCode} = capture(`npm view '${name}' repository.url homepage --json`);
  if (exitCode !== 0) return null;
  let answer: {'repository.url'?: unknown; homepage?: unknown} | null;
  try {
    answer = JSON.parse(stdout);
  } catch {
    return null;
  }
  const repository = answer?.['repository.url'];
  const github = typeof repository === 'string' ? /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:#.*)?$/.exec(repository) : null;
  if (github) return `https://github.com/${github[1]}/${github[2]}/releases`;
  const home = answer?.homepage;
  return typeof home === 'string' && LINK.test(home) ? home : null;
}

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
