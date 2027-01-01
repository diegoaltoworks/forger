/**
 * The judgements of an attempt that has not given a verdict yet: what a verify
 * run hands the verifier's session, how one reported judgement is held to the
 * same rules as a final one, and which kept ones still count. Pure.
 */

import {checkVerdict, type CheckedEntry, type Criterion, type Evidence, type EvidenceKind, type Judgement, type Missing} from '../verdict';

/** Set only in the verifier's session: `verify-note` and the hook tell it from a worker's by this. */
export const VERIFY_RUN_VAR = 'FORGER_VERIFY_RUN';

export interface VerifyRun {
  /** Where the judgements of this head are kept. */
  notes: string;
  /** The copy's command log. */
  log: string;
  /** The root of the copy. */
  root: string;
  /** The criteria this verifier was asked to judge. */
  criteria: Criterion[];
}

export interface KeptJudgement extends CheckedEntry {
  /** The criterion as it read when judged: an edited criterion is judged again. */
  text: string;
}

export function parseVerifyRun(value: string | undefined): VerifyRun | null {
  if (!value) return null;
  try {
    const r = JSON.parse(value) as Partial<VerifyRun>;
    return typeof r.notes === 'string' && typeof r.log === 'string' && typeof r.root === 'string' && Array.isArray(r.criteria) ? (r as VerifyRun) : null;
  } catch {
    return null;
  }
}

const CITABLE: readonly EvidenceKind[] = ['file', 'command', 'test', 'screenshot'];

/** `kind:ref` as written on the command line; null for anything else. */
function parseEvidence(text: string): Evidence | null {
  const at = text.indexOf(':');
  const kind = text.slice(0, at) as EvidenceKind;
  const ref = text.slice(at + 1).trim();
  return at > 0 && CITABLE.includes(kind) && ref ? {kind, ref} : null;
}

export interface Note {
  criterion: string;
  result: string;
  evidence: string[];
  missing?: string | undefined;
}

export type Noted = {kept: KeptJudgement} | {refused: string};

/** One reported judgement, held to the rules of a final verdict; a `met` whose evidence fails is not kept. */
export function takeNote(run: VerifyRun, note: Note, resolves: (e: Evidence) => boolean): Noted {
  const id = /^\d+$/.test(note.criterion) ? `c${note.criterion}` : note.criterion;
  const criterion = run.criteria.find(c => c.id === id);
  if (!criterion) return {refused: `${id} is not a criterion this run was asked to judge (${run.criteria.map(c => c.id).join(', ')})`};
  const evidence: Evidence[] = [];
  for (const text of note.evidence) {
    const parsed = parseEvidence(text);
    if (!parsed) return {refused: `evidence "${text}" is not kind:ref, with kind one of ${CITABLE.join(', ')}`};
    evidence.push(parsed);
  }
  const entry = {criterion: id, verdict: note.result as Judgement, evidence, ...(note.missing ? {missing: note.missing as Missing} : {})};
  const {problems, entries} = checkVerdict([criterion], [entry], resolves);
  if (problems.length > 0) return {refused: problems.join('; ')};
  const [checked] = entries;
  if (checked === undefined) return {refused: `${id} was not judged`};
  if (checked.demoted) return {refused: `${id} does not count: ${checked.demoted}`};
  return {kept: {...checked, text: criterion.text}};
}

/**
 * The kept judgements that count for these criteria, the last one per criterion.
 * A `cannot_tell` over the environment says nothing about the change, so it is judged again.
 */
export function keptFor(criteria: Criterion[], lines: string): KeptJudgement[] {
  const latest = new Map<string, KeptJudgement>();
  for (const line of lines.split(/\r?\n/)) {
    try {
      const k = JSON.parse(line) as KeptJudgement;
      if (typeof k.criterion === 'string' && typeof k.verdict === 'string' && Array.isArray(k.evidence)) latest.set(k.criterion, k);
    } catch {
      // a torn or empty line loses one judgement, not the file
    }
  }
  return criteria.flatMap(c => {
    const k = latest.get(c.id);
    return k && k.text === c.text && k.missing !== 'infra' ? [k] : [];
  });
}

/**
 * The judgements in a file that came back from a sandbox, each held to the rules again: the code under test
 * ran beside that file, so a line in it is a claim and not yet a kept judgement.
 */
export function returnedNotes(run: VerifyRun, text: string, resolves: (e: Evidence) => boolean): KeptJudgement[] {
  return keptFor(run.criteria, text).flatMap(k => {
    const noted = takeNote(run, {criterion: k.criterion, result: k.verdict, evidence: k.evidence.map(e => `${e?.kind}:${e?.ref}`), missing: k.missing}, resolves);
    return 'kept' in noted ? [noted.kept] : [];
  });
}

/** The line of the verifier's input that tells it to report as it goes. */
export function noteInstruction(command: string): string {
  return `As soon as you reach the judgement of a criterion, and before you start on the next, report it with ${command} --criterion <id> --result met|not_met|cannot_tell --evidence <kind>:<ref> (--evidence once per citation, for example --evidence "command:bun test" or --evidence file:src/a.ts:10; with cannot_tell add --missing <value>). It is kept if this session ends before your reply; a refusal says why it does not count. Your reply still holds every criterion you were asked for.`;
}

/** The section of the verifier's input that lists what an earlier attempt on this head settled. */
export function keptSection(kept: KeptJudgement[]): string[] {
  if (kept.length === 0) return [];
  return [
    '',
    '## Already judged on this head (do not judge these again)',
    ...kept.map(k => `- ${k.criterion}: ${k.text} -> ${k.verdict}${k.missing ? ` (${k.missing})` : ''}${k.evidence.length > 0 ? `; ${k.evidence.map(e => `${e.kind} ${e.ref}`).join('; ')}` : ''}`),
  ];
}
