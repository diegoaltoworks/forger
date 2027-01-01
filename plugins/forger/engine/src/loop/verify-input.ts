/**
 * What the verifier is given and how its answer is read (ADR 0010). The input
 * is built from the criteria, the diff and the gate result and from nothing
 * else: the worker's transcript, the PR body and the commit messages are the
 * worker's claims, so this function has no parameter that could carry them.
 * Pure: whether evidence resolves is a predicate the caller passes in.
 */

import type {Tier, WorkloopConfig} from '../config';
import {checkVerdict, reduceVerdict, type CheckedEntry, type Criterion, type Decision, type Evidence, type VerdictEntry} from './verdict';
import type {ChecksConclusion} from './pr-checks';
import {keptSection, noteInstruction, type KeptJudgement} from './verify-progress/judgements';

interface GateResult {
  checks: ChecksConclusion | 'unknown';
  failing_checks: string[];
}

export interface VerifierInput {
  criteria: Criterion[];
  diff: string;
  /** Whether the diff holds a one-line summary in place of a file. */
  summarised?: boolean;
  /** Criteria the engine decided itself; listed so the verifier does not judge them. */
  decided?: Criterion[];
  gate: GateResult;
  /** Criteria already met from the head's checks, with the checks each was taken from. */
  fromChecks?: {text: string; checks: string[]}[];
  /** Images the PR changed under docs/screenshots/; empty when it changed none. */
  screenshots?: string[];
  /** Changed images the owner approved as baselines; `check ui` already holds them to the baseline, so they are not judged. */
  approved?: string[];
  /** Whether a setup command ran in the copy; absent means none did. */
  setupRan?: boolean;
  /** The command prefix that records a command in the copy's log; absent when no log is kept. */
  runLogged?: string | undefined;
  /** The command prefix that reports one judgement as it is reached; absent when none is kept. */
  note?: string | undefined;
  /** What an earlier attempt on this head judged; listed so the verifier does not judge it again. */
  kept?: KeptJudgement[];
  /** Citations of the previous round that did not check out, per criterion; present in the second round. */
  failedCitations?: {criterion: string; citations: string[]}[] | undefined;
}

export function buildVerifierInput(input: VerifierInput): string {
  const criteria = input.criteria.map(c => `- ${c.id}: ${c.text}${c.ui ? ' (UI state)' : ''}`).join('\n');
  const shots = input.screenshots ?? [];
  const approved = input.approved ?? [];
  const gate =
    input.gate.checks === 'failure'
      ? `failure (${input.gate.failing_checks.join(', ') || 'unnamed'})`
      : input.gate.checks;
  return [
    'You are the verifier. Decide, for each acceptance criterion below, whether the built result in the current directory meets it.',
    input.setupRan
      ? 'The current directory is a writable, disposable copy of the change with its dependencies installed: run the tests and the gates in it, and write whatever they need. It is thrown away afterwards, so nothing you write counts. Do not push, and do not change the pull request.'
      : 'The current directory is a writable, disposable copy of the change. No setup ran in it, so its dependencies are not installed: a command that fails because a dependency is missing is "cannot_tell" with missing "infra", never "not_met". Run the tests and the gates in it, and write whatever they need. It is thrown away afterwards, so nothing you write counts. Do not push, and do not change the pull request.',
    'For each criterion answer "met", "not_met" or "cannot_tell". "met" and "not_met" need evidence: a file with line (kind "file", ref "path:line"), a command you ran (kind "command"), or a test name (kind "test", ref the name the run reported, "describe > test" for a test inside a describe). Run a test tool so that it prints one line per test with the name of the test (for vitest its verbose reporter, for Playwright its list reporter); a test that was skipped is not evidence. If you cannot tell, say cannot_tell; do not guess.',
    'The engine checks every piece of evidence against what it recorded in the copy: a file must exist and the line be in it, a test must appear passed in a recorded run, a command must be in the command log with exit 0, a screenshot must exist. A "met" whose evidence does not check out is turned into "cannot_tell". Every "cannot_tell" must carry "missing", one of: no_state (no screenshot or state shows it), no_test (no test covers it), no_data (nothing to observe it with), infra (the environment failed), ambiguous_criterion (the criterion cannot be decided as written); an answer without it is rejected.',
    ...(input.runLogged ? [`Run every command you cite through ${input.runLogged} -- <command>, which records it; a command run any other way is not in the log. A cited command is matched on its folder and its words: a leading "cd FOLDER &&" or a sh -c or bash -c wrapper and the style of quoting do not matter, but the folder, the arguments and the exit code 0 do.`] : []),
    ...(input.note ? [noteInstruction(input.note)] : []),
    'Reply with one JSON object and nothing after it: {"verdict":[{"criterion":"c1","verdict":"met","evidence":[{"kind":"file","ref":"src/a.ts:10"}]},{"criterion":"c2","verdict":"cannot_tell","missing":"no_test","evidence":[]}]}. Judge every criterion exactly once, using the ids below.',
    ...(input.failedCitations && input.failedCitations.length > 0
      ? ['', '## Second round', 'Your previous answer cited evidence the engine could not confirm. Re-judge these criteria and fix or replace the citations:', ...input.failedCitations.map(f => `- ${f.criterion}: ${f.citations.join('; ')}`)]
      : []),
    ...(shots.length > 0
      ? [
          'The change includes screenshots. Open each one and look at it. Judge a UI state, and any criterion about what is visible, from the image itself: if the image shows a defect (a banner or button that should not be there, text with a missing value, content that is absent), the answer is "not_met". Cite the image as evidence of kind "screenshot", ref the path. A UI state that no screenshot shows is "cannot_tell", never "met".',
          '',
          '## Changed screenshots',
          ...shots.map(s => `- ${s}`),
        ]
      : []),
    ...(approved.length > 0
      ? ['', '## Approved screenshots (not shown)', 'The owner approved these images as baselines and `check ui` holds them to the baseline. Do not judge them and do not cite them:', ...approved.map(s => `- ${s}`)]
      : []),
    '',
    '## Acceptance criteria',
    criteria,
    ...((input.decided ?? []).length > 0
      ? ['', '## Decided by the engine (do not judge these)', ...(input.decided ?? []).map(c => `- ${c.text}`)]
      : []),
    ...((input.fromChecks ?? []).length > 0
      ? ['', '## Already met from the checks (do not judge or run these)', ...(input.fromChecks ?? []).map(c => `- ${c.text} (checks: ${c.checks.join(', ')})`)]
      : []),
    ...keptSection(input.kept ?? []),
    '',
    `## Gate result for the head commit: ${gate}`,
    '',
    ...(input.summarised ? ['A file given as one line saying its content is not shown is generated or binary. Open it only when a criterion is about it.', ''] : []),
    '## Diff against the base',
    input.diff,
  ].join('\n');
}

/**
 * The tier the verifier runs on: the configured one, else the first priority
 * tier whose model differs from the default (worker) tier's, else the default.
 */
export function verifierTier(config: Pick<WorkloopConfig, 'verifier' | 'model_by_priority'>): Tier {
  if (config.verifier) return config.verifier;
  const worker = config.model_by_priority.default;
  const other = Object.values(config.model_by_priority).find(t => t.model !== worker.model);
  return other ?? worker;
}

/** The JSON object in the verifier's reply: the whole text, a fenced block, or the outermost braces. */
export function extractVerdict(output: string): VerdictEntry[] | null {
  const text = output.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/g;
  const candidates = [text, ...[...text.matchAll(fenced)].map(m => (m[1] ?? '').trim())];
  const open = text.indexOf('{');
  const close = text.lastIndexOf('}');
  if (open >= 0 && close > open) candidates.push(text.slice(open, close + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as {verdict?: unknown};
      if (parsed && Array.isArray(parsed.verdict)) return parsed.verdict as VerdictEntry[];
    } catch {
      // try the next candidate
    }
  }
  return null;
}

export interface VerdictRecord {
  pr: number;
  /** The head commit verified; a later push makes the record stale. */
  head: string;
  /** The branch it was judged against. */
  base?: string;
  ticket: string;
  verifier: string;
  decision: Decision;
  entries: CheckedEntry[];
  /** The criteria met from the head's checks without being run, with those checks; set only by the engine. */
  fromChecks?: {criterion: string; checks: string[]}[];
  /** The generated and binary files the verifier got one line for in place of their diff. */
  summarised?: string[];
  /** Why the output was rejected; empty when it was valid. */
  problems: string[];
  at: string;
  /** True when no verdict could be read from the verifier's reply at all. */
  noVerdict?: boolean;
  /** The verifier's reply, kept beside this record when no verdict was read from it; null when none was kept. */
  reply?: string | null;
  /** The copy's command log, kept beside this record when the verdict is not a pass or a citation did not check out; null when none was kept. */
  commandLog?: string | null;
  /** The setup command that ran in the verifier's copy and where it came from; null when none ran. */
  setup?: {command: string; source: 'configured' | 'gates' | 'lockfile'} | null;
  /** The engine's proof that it wrote this record; see `engine-home/seal.ts`. */
  seal?: string;
}

export interface RecordSubject {
  pr: number;
  head: string;
  ticket: string;
  verifier: string;
  at: string;
}

/**
 * A valid reply is recorded as judged (unresolvable `met` demoted). A reply that
 * cannot be read, or breaks the validator's rules, is recorded as `cannot_tell`
 * for every criterion, so it blocks and is never passed on trust.
 */
export function recordVerdict(
  subject: RecordSubject,
  criteria: Criterion[],
  reply: string,
  resolves: (e: Evidence) => boolean,
  settled: ReadonlySet<string> = new Set(),
): VerdictRecord {
  // a verifier that repeats a kept judgement does not make the rest of its reply invalid
  const verdict = extractVerdict(reply)?.filter(e => !settled.has(e.criterion)) ?? null;
  const checked = verdict ? checkVerdict(criteria, verdict, resolves) : null;
  const unread = reply.trim() === '' ? 'the verifier said nothing' : 'the verifier reply holds no JSON verdict';
  const problems = verdict ? checked!.problems : [unread];
  const entries: CheckedEntry[] =
    checked && problems.length === 0
      ? checked.entries
      : criteria.map(c => ({criterion: c.id, verdict: 'cannot_tell', missing: 'infra', evidence: [], demoted: 'the verifier output was invalid'}));
  return {...subject, decision: reduceVerdict(entries), entries, problems, ...(verdict ? {} : {noVerdict: true})};
}
