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
  let out = text;
  const r = strip(root);
  if (r !== '') out = out.replace(new RegExp(`${escapeRegex(r)}(?:/|(?![\\w.-]))`, 'g'), m => (m.endsWith('/') ? '' : '.'));
  const h = strip(home);
  if (h !== '') out = out.replace(new RegExp(`${escapeRegex(h)}(?![\\w.-])`, 'g'), '~');
  return out;
}
