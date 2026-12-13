/**
 * Whether an owner's approval of an `owner reviews` ticket is proved. Text in an
 * issue body is writable by anyone who can edit the issue, so an approval counts
 * only when the tracker names its author and that account may approve. Pure:
 * the tracker reads the proof.
 */

import type {ApprovalProof, AuthoredText} from '../../ports';
import {DECISIONS_HEADING} from '../decision';
import {APPROVAL_ENTRY, WITHDRAWAL_ENTRY} from '../owner-review';

/** The first line of a comment `approve` or `send-back` posts; the second line is the entry. */
const APPROVAL_MARKER = '<!-- forger:approval -->';

type Kind = 'approved' | 'withdrawn';

interface ApprovalRecord {
  kind: Kind;
  author: string | null;
  at: string;
}

/** The text of an approval comment. */
export function approvalComment(kind: Kind): string {
  return `${APPROVAL_MARKER}\n${kind === 'approved' ? APPROVAL_ENTRY : WITHDRAWAL_ENTRY}`;
}

function commentKind(text: string): Kind | null {
  const lines = text.trim().split(/\r?\n/).map(l => l.trim());
  if (lines[0] !== APPROVAL_MARKER) return null;
  return lines[1] === APPROVAL_ENTRY ? 'approved' : lines[1] === WITHDRAWAL_ENTRY ? 'withdrawn' : null;
}

const LEGACY_LINE = new RegExp(`^[-*]\\s+\\d{4}-\\d{2}-\\d{2},\\s[^:]+:\\s*(${APPROVAL_ENTRY}|${WITHDRAWAL_ENTRY})\\s*$`);

/** The approval lines under Decisions in the body, in order. */
function legacyLines(body: string): Array<{line: string; kind: Kind}> {
  let inSection = false;
  const found: Array<{line: string; kind: Kind}> = [];
  for (const line of body.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    if (/^#{1,2}\s/.test(line)) inSection = line.trim() === DECISIONS_HEADING;
    else if (inSection) {
      const entry = LEGACY_LINE.exec(line);
      if (entry) found.push({line: line.trim(), kind: entry[1] === APPROVAL_ENTRY ? 'approved' : 'withdrawn'});
    }
  }
  return found;
}

/** An old-form line is written by whoever saved the first version of the body that holds it. */
function legacyRecords(body: string, edits: AuthoredText[]): ApprovalRecord[] {
  const ordered = [...edits].sort((a, b) => a.at.localeCompare(b.at));
  return legacyLines(body).map(({line, kind}) => {
    const first = ordered.find(e => e.text.split(/\r?\n/).some(l => l.trim() === line));
    return {kind, author: first?.author ?? null, at: first?.at ?? ''};
  });
}

/**
 * True when the latest approval or withdrawal that counts is an approval. An
 * approval counts only from an account that may approve; a withdrawal counts
 * from anyone, since it can only hold a pull request back.
 */
export function approvalProved(proof: ApprovalProof): boolean {
  const owners = new Set(proof.owners.map(o => o.toLowerCase()));
  const records: ApprovalRecord[] = [
    ...legacyRecords(proof.body, proof.edits),
    ...proof.comments.flatMap(c => {
      const kind = commentKind(c.text);
      return kind ? [{kind, author: c.author, at: c.at}] : [];
    }),
  ].sort((a, b) => a.at.localeCompare(b.at));
  let approved = false;
  for (const r of records) {
    if (r.kind === 'withdrawn') approved = false;
    else if (r.author !== null && owners.has(r.author.toLowerCase())) approved = true;
  }
  return approved;
}
