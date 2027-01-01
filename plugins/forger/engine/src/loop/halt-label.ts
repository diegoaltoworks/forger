/**
 * HALT from two sources (ADR 0015): the `halted` label on the pinned loop
 * issue, which the owner clears from the tracker, and the local HALT file, a
 * per-machine kill switch. Pure: facts in, decision out.
 */

export const HALT_LABEL = 'halted';
export const LOOP_ISSUE_TITLE = 'Forger loop';
/** Starts every comment the supervisor writes on the loop issue, so none is read as the reason of a halt. */
export const SUPERVISOR_COMMENT = 'forger supervisor:';

export interface HaltFacts {
  /** The pinned issue carries the halted label. */
  label: boolean;
  /** The reason the label was set with, when known. */
  labelReason: string | null;
  /** Contents of the local HALT file; null when there is none. */
  file: string | null;
}

export type HaltDecision =
  | {halted: false}
  | {halted: true; source: 'label' | 'file' | 'both'; reason: string};

export function decideHalt(facts: HaltFacts): HaltDecision {
  const labelReason = facts.labelReason?.trim() || 'halted by the halted label';
  const fileReason = facts.file === null ? null : facts.file.trim() || 'HALT file';
  if (facts.label && fileReason !== null) return {halted: true, source: 'both', reason: labelReason};
  if (facts.label) return {halted: true, source: 'label', reason: labelReason};
  if (fileReason !== null) return {halted: true, source: 'file', reason: fileReason};
  return {halted: false};
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Makes a text fit for the tracker, which may be public: a path at or under
 * the repository root is written relative to it, any other path under the
 * home folder starts with `~`. Text with neither is returned unchanged.
 */
export function postable(text: string, root: string, home: string): string {
  const strip = (s: string): string => s.replace(/\/+$/, '');
  const nested = (s: string): boolean => s.lastIndexOf('/') > 0;
  // `/root` or `/app` is also the end of many a URL and longer path, so a folder of one name counts only where a path
  // starts: after no path character, or after a line break as JSON writes it.
  const at = (s: string): string => `${nested(s) ? '' : '(?:(?<![\\w.~-])|(?<=\\\\[nrt]))'}${escapeRegex(s)}`;
  let out = text;
  const r = strip(root);
  if (r !== '') out = out.replace(new RegExp(`${at(r)}(?:/|(?![\\w.-]))`, 'g'), m => (m.endsWith('/') ? '' : '.'));
  const h = strip(home);
  if (h === '') return out;
  out = out.replace(new RegExp(`${at(h)}(?![\\w.-])`, 'g'), '~');
  // Some tools name a folder by its path with dashes, which carries the user's name as well.
  return nested(h) ? out.replace(new RegExp(`(?<!\\w)${escapeRegex(h.replace(/[^A-Za-z0-9]/g, '-'))}(?![A-Za-z0-9])`, 'g'), '~') : out;
}
