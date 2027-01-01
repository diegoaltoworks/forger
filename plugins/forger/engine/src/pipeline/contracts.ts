/**
 * Output contracts (ADR 0016 section 2): the shape of what a slot's skill leaves
 * for the next stage, and a pure validator per contract over the parsed result
 * plus facts the caller passes in. `verdict`, `pr_body` and `rebase_clean` are
 * validated by the loop's own validators, wired in `cli/contract.ts`.
 */

export type ContractName =
  | 'decisions'
  | 'glossary_entries'
  | 'wireframe'
  | 'concepts'
  | 'tests_written'
  | 'diagnosis'
  | 'review_findings'
  | 'risk_report'
  | 'pr_body'
  | 'rebase_clean'
  | 'verdict'
  | 'retro_proposals'
  | 'critique'
  | 'triage'
  | 'decision_view';

/** The contract each built-in slot leaves. A slot an overlay adds names its own contract in the definition. */
export const CONTRACT_FOR_SLOT: Readonly<Record<string, ContractName>> = {
  interview: 'decisions',
  glossary: 'glossary_entries',
  design: 'wireframe',
  prototype: 'concepts',
  test_first: 'tests_written',
  diagnose: 'diagnosis',
  review: 'review_findings',
  ci_review: 'review_findings',
  design_review: 'review_findings',
  risk: 'risk_report',
  pr_body: 'pr_body',
  merge_conflicts: 'rebase_clean',
  verify: 'verdict',
  retro: 'retro_proposals',
  critique: 'critique',
  triage: 'triage',
  decision_view: 'decision_view',
};

export const CONTRACT_NAMES = [...new Set(Object.values(CONTRACT_FOR_SLOT))] as ContractName[];

export function contractForSlot(slot: string): ContractName | undefined {
  return CONTRACT_FOR_SLOT[slot];
}

/** What the caller knows that the result cannot vouch for itself. */
export interface ContractFacts {
  /** Paths the branch's diff touches. */
  diffPaths: string[];
  /** The ticket's acceptance criteria, as `verdict.ts` parses them. */
  criteria: Array<{id: string; text: string}>;
  /** The gates command, for `diagnose` to hold the reproduced command against. */
  gateCommand: string | null;
  fileExists: (path: string) => boolean;
  /** Whether a file's text contains a term. */
  fileContains: (path: string, term: string) => boolean;
  isTestFile: (path: string) => boolean;
}

export const TEST_FILE = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[a-z]+$|_test\.[a-z]+$|(^|\/)test_[^/]+$/i;

export const NO_FACTS: ContractFacts = {
  diffPaths: [],
  criteria: [],
  gateCommand: null,
  fileExists: () => false,
  fileContains: () => false,
  isTestFile: () => false,
};

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function entries(value: unknown, what: string, problems: string[]): Obj[] | null {
  if (!Array.isArray(value)) {
    problems.push(`${what} must be an array`);
    return null;
  }
  return value.map((v, i) => {
    if (isObj(v)) return v;
    problems.push(`${what}[${i}] must be an object`);
    return {};
  });
}

function decisions(value: unknown): string[] {
  if (isObj(value) && value.none === true) return [];
  const problems: string[] = [];
  const list = entries(value, 'decisions', problems);
  if (!list) return problems;
  if (list.length === 0) problems.push('decisions is empty: give at least one entry, or {"none": true}');
  list.forEach((e, i) => {
    if (!text(e.question)) problems.push(`decisions[${i}] has no question`);
    if (!text(e.answer)) problems.push(`decisions[${i}] has no answer`);
    if (e.source !== 'owner' && e.source !== 'default') problems.push(`decisions[${i}] source must be "owner" or "default"`);
    if (e.source === 'default' && (!text(e.recommended) || e.answer !== e.recommended)) {
      problems.push(`decisions[${i}] is a default answer, so its answer must be the recommended one`);
    }
  });
  return problems;
}

function glossaryEntries(value: unknown, f: ContractFacts): string[] {
  const problems: string[] = [];
  const list = entries(value, 'glossary_entries', problems);
  list?.forEach((e, i) => {
    const subject = text(e.term) ? e.term : text(e.adr) ? e.adr : null;
    if (subject === null) problems.push(`glossary_entries[${i}] names neither a term nor an adr`);
    if (!text(e.file)) {
      problems.push(`glossary_entries[${i}] has no file`);
      return;
    }
    if (!f.diffPaths.includes(e.file)) problems.push(`glossary_entries[${i}] file ${e.file} is not in the diff`);
    else if (text(e.term) && !f.fileContains(e.file, e.term)) problems.push(`glossary_entries[${i}] term "${e.term}" does not appear in ${e.file}`);
  });
  return problems;
}

function wireframe(value: unknown, f: ContractFacts): string[] {
  if (!isObj(value)) return ['wireframe must be an object with html and png paths'];
  const problems: string[] = [];
  for (const [key, ext] of [['html', '.html'], ['png', '.png']] as const) {
    const p = value[key];
    if (!text(p)) problems.push(`wireframe has no ${key} path`);
    else if (!p.endsWith(ext)) problems.push(`wireframe ${key} ${p} is not a ${ext} file`);
    else if (!f.fileExists(p)) problems.push(`wireframe ${key} ${p} does not exist`);
  }
  return problems;
}

function concepts(value: unknown, f: ContractFacts): string[] {
  const problems: string[] = [];
  const list = entries(value, 'concepts', problems);
  if (!list) return problems;
  if (list.length < 2 || list.length > 3) problems.push(`concepts must hold two or three concepts, got ${list.length}`);
  const paths = new Set<string>();
  list.forEach((e, i) => {
    const at = `concepts[${i}]`;
    if (!text(e.path)) problems.push(`${at} has no path`);
    else if (!e.path.endsWith('.html')) problems.push(`${at} path ${e.path} is not a .html file`);
    else if (!f.fileExists(e.path)) problems.push(`${at} path ${e.path} does not exist`);
    else if (paths.has(e.path)) problems.push(`${at} path ${e.path} repeats an earlier concept`);
    else paths.add(e.path);
    if (!text(e.axis)) problems.push(`${at} names no axis`);
    if (!text(e.pitch)) problems.push(`${at} has no pitch`);
    else if (/\r|\n/.test(e.pitch.trim())) problems.push(`${at} pitch must be one line`);
  });
  return problems;
}

function testsWritten(value: unknown, f: ContractFacts): string[] {
  const problems: string[] = [];
  const list = entries(value, 'tests_written', problems);
  if (!list) return problems;
  const named = new Set<string>();
  list.forEach((e, i) => {
    const crit = f.criteria.find(c => c.id === e.criterion || c.text === e.criterion);
    if (!crit) problems.push(`tests_written[${i}] names criterion ${JSON.stringify(e.criterion)}, which the ticket does not have`);
    else named.add(crit.id);
    if (text(e.waived)) return;
    if (!text(e.file)) problems.push(`tests_written[${i}] has no file`);
    else if (!f.diffPaths.includes(e.file)) problems.push(`tests_written[${i}] file ${e.file} is not in the diff`);
    else if (!f.isTestFile(e.file)) problems.push(`tests_written[${i}] file ${e.file} is not a test file`);
    if (!text(e.test)) problems.push(`tests_written[${i}] names no test`);
  });
  for (const c of f.criteria) {
    if (!named.has(c.id)) problems.push(`criterion ${c.id} has no test and no waiver: ${c.text}`);
  }
  return problems;
}

function diagnosis(value: unknown, f: ContractFacts): string[] {
  if (!isObj(value)) return ['diagnosis must be an object'];
  const problems: string[] = [];
  if (!text(value.command)) problems.push('diagnosis has no command');
  else if (f.gateCommand !== null && !f.gateCommand.includes(value.command.trim())) {
    problems.push(`diagnosis command "${value.command}" is not the red gate or a part of it`);
  }
  if (!int(value.exit)) problems.push('diagnosis exit must be an integer');
  else if (value.exit === 0) problems.push('diagnosis exit is 0: the reproduced command must fail');
  if (!text(value.excerpt)) problems.push('diagnosis excerpt is empty');
  if (!text(value.hypothesis)) problems.push('diagnosis has no hypothesis');
  if (value.result !== 'confirmed' && value.result !== 'refuted') problems.push('diagnosis result must be "confirmed" or "refuted"');
  return problems;
}

const SEVERITIES = ['low', 'medium', 'high', 'critical'];

function reviewFindings(value: unknown, f: ContractFacts): string[] {
  const problems: string[] = [];
  const list = entries(value, 'review_findings', problems);
  list?.forEach((e, i) => {
    const at = `review_findings[${i}]`;
    if (typeof e.severity !== 'string' || !SEVERITIES.includes(e.severity)) problems.push(`${at} severity must be one of ${SEVERITIES.join(', ')}`);
    if (!text(e.file)) problems.push(`${at} has no file`);
    else if (!f.diffPaths.includes(e.file)) problems.push(`${at} file ${e.file} is not in the diff`);
    if (!int(e.line) || e.line < 1) problems.push(`${at} line must be a positive integer`);
    if (!text(e.summary)) problems.push(`${at} has no summary`);
    const needs = e.severity !== 'low';
    if (e.disposition === undefined && needs) problems.push(`${at} is ${String(e.severity)} and has no disposition`);
    else if (e.disposition !== undefined && e.disposition !== 'fixed' && e.disposition !== 'declined') problems.push(`${at} disposition must be "fixed" or "declined"`);
    else if (e.disposition === 'declined' && !text(e.reason)) problems.push(`${at} is declined without a reason`);
  });
  return problems;
}

function riskReport(value: unknown): string[] {
  if (!isObj(value)) return ['risk_report must be an object'];
  const problems: string[] = [];
  const beyond = entries(value.beyond_diff, 'risk_report.beyond_diff', problems);
  beyond?.forEach((e, i) => {
    if (!text(e.path)) problems.push(`risk_report.beyond_diff[${i}] has no path`);
    if (!text(e.why)) problems.push(`risk_report.beyond_diff[${i}] has no why`);
  });
  const ran = entries(value.ran, 'risk_report.ran', problems);
  ran?.forEach((e, i) => {
    if (!text(e.command)) problems.push(`risk_report.ran[${i}] has no command`);
    if (!int(e.exit)) problems.push(`risk_report.ran[${i}] has no exit code`);
  });
  return problems;
}

const RUNGS = ['check', 'test', 'tool', 'doc'];

function retroProposals(value: unknown): string[] {
  const problems: string[] = [];
  const list = entries(value, 'retro_proposals', problems);
  list?.forEach((e, i) => {
    if (!text(e.lesson)) problems.push(`retro_proposals[${i}] has no lesson`);
    if (typeof e.rung !== 'string' || !RUNGS.includes(e.rung)) problems.push(`retro_proposals[${i}] rung must be one of ${RUNGS.join(', ')}`);
    if (!text(e.target)) problems.push(`retro_proposals[${i}] names no target path`);
  });
  return problems;
}

/** The dimensions a critique compares, in the order they are reported. */
const CRITIQUE_DIMENSIONS = ['feel', 'readability', 'feedback', 'fidelity'] as const;
/** Finding severities, most severe first; a critique lists its findings in this order. */
export const CRITIQUE_SEVERITIES = ['high', 'medium', 'low'] as const;
const CRITIQUE_CLOSER = ['a', 'b', 'neither'];
const CAPTURE_FILE = /\.(png|jpe?g|gif|webp|webm|mp4)$/i;

function critique(value: unknown, f: ContractFacts): string[] {
  if (!isObj(value)) return ['critique must be an object with dimensions and findings'];
  const problems: string[] = [];
  const dims = entries(value.dimensions, 'critique.dimensions', problems);
  const seen = new Set<string>();
  dims?.forEach((d, i) => {
    const at = `critique.dimensions[${i}]`;
    const name = d.name as (typeof CRITIQUE_DIMENSIONS)[number];
    if (!CRITIQUE_DIMENSIONS.includes(name)) problems.push(`${at} name must be one of ${CRITIQUE_DIMENSIONS.join(', ')}`);
    else if (seen.has(name)) problems.push(`${at} repeats the dimension ${name}`);
    else seen.add(name);
    if (!CRITIQUE_CLOSER.includes(d.closer as string)) problems.push(`${at} closer must be one of ${CRITIQUE_CLOSER.join(', ')}`);
    if (!text(d.reason)) problems.push(`${at} has no reason`);
  });
  // No dimension at all is the answer of a critic that was given one version.
  if (dims && dims.length > 0) for (const name of CRITIQUE_DIMENSIONS) if (!seen.has(name)) problems.push(`critique.dimensions has no ${name} dimension`);
  const findings = entries(value.findings, 'critique.findings', problems);
  let rank = 0;
  findings?.forEach((e, i) => {
    const at = `critique.findings[${i}]`;
    const sev = CRITIQUE_SEVERITIES.indexOf(e.severity as (typeof CRITIQUE_SEVERITIES)[number]);
    if (sev === -1) problems.push(`${at} severity must be one of ${CRITIQUE_SEVERITIES.join(', ')}`);
    else if (sev < rank) problems.push(`${at} is out of order: list findings most severe first`);
    else rank = sev;
    if (!CRITIQUE_DIMENSIONS.includes(e.dimension as (typeof CRITIQUE_DIMENSIONS)[number])) problems.push(`${at} dimension must be one of ${CRITIQUE_DIMENSIONS.join(', ')}`);
    if (!text(e.title)) problems.push(`${at} has no title`);
    else if (/\r|\n/.test(e.title.trim())) problems.push(`${at} title must be one line`);
    if (!text(e.body)) problems.push(`${at} has no body: phrase it as a proposed ticket`);
    if (!text(e.evidence)) problems.push(`${at} cites no capture or screenshot`);
    else if (!CAPTURE_FILE.test(e.evidence)) problems.push(`${at} evidence ${e.evidence} is not an image or video`);
    else if (!f.fileExists(e.evidence)) problems.push(`${at} evidence ${e.evidence} does not exist`);
  });
  return problems;
}

/** What a triage may decide about a report. */
const TRIAGE_OUTCOMES = ['fix', 'already_fixed', 'not_a_defect', 'needs_more'] as const;

function triage(value: unknown, f: ContractFacts): string[] {
  if (!isObj(value)) return ['triage must be an object with an issue, an outcome and a reply'];
  const problems: string[] = [];
  if (!int(value.issue) || value.issue < 1) problems.push('triage has no issue number');
  const outcome = value.outcome as (typeof TRIAGE_OUTCOMES)[number];
  const known = TRIAGE_OUTCOMES.includes(outcome);
  if (!known) problems.push(`triage outcome must be one of ${TRIAGE_OUTCOMES.join(', ')}`);
  const fix = outcome === 'fix';
  const confirmed = value.confirmed === undefined && !fix ? [] : entries(value.confirmed, 'triage.confirmed', problems);
  confirmed?.forEach((e, i) => {
    const at = `triage.confirmed[${i}]`;
    if (!text(e.file)) problems.push(`${at} has no file`);
    else if (!f.fileExists(e.file)) problems.push(`${at} file ${e.file} does not exist`);
    if (!int(e.line) || e.line < 1) problems.push(`${at} has no line`);
  });
  if (fix && confirmed?.length === 0) problems.push('triage is a fix but confirms no file in the code');
  if (fix) {
    if (!text(value.drafts)) problems.push('triage is a fix but names no drafts file');
    else if (!f.fileExists(value.drafts)) problems.push(`triage drafts ${value.drafts} does not exist`);
  }
  if (!text(value.reply)) problems.push('triage has no reply draft');
  return problems;
}

const AGREEMENTS = ['easy', 'thought'];
/** What makes a decision need thought rather than a group answer. */
const THOUGHT_REASONS = ['sets_direction', 'irreversible', 'spends_money', 'widens_agent', 'evidence_both_ways'] as const;
const VIEW_FILE = /\.(html|svg)$/i;

function decisionView(value: unknown, f: ContractFacts): string[] {
  if (!isObj(value)) return ['decision_view must be an object with items and a file or a table'];
  const problems: string[] = [];
  if (text(value.file)) {
    if (!VIEW_FILE.test(value.file)) problems.push(`decision_view file ${value.file} is not a .html or .svg file`);
    else if (!f.fileExists(value.file)) problems.push(`decision_view file ${value.file} does not exist`);
  } else if (!text(value.table)) problems.push('decision_view has neither a file nor a table');
  const items = entries(value.items, 'decision_view.items', problems);
  if (items?.length === 0) problems.push('decision_view.items is empty');
  const seen = new Set<number>();
  items?.forEach((e, i) => {
    const at = `decision_view.items[${i}]`;
    if (!int(e.item) || e.item < 1) problems.push(`${at} has no item number`);
    else if (seen.has(e.item)) problems.push(`${at} repeats item ${e.item}`);
    else seen.add(e.item);
    if (!['high', 'medium', 'low'].includes(e.severity as string)) problems.push(`${at} severity must be one of high, medium, low`);
    if (!AGREEMENTS.includes(e.agreement as string)) problems.push(`${at} agreement must be one of ${AGREEMENTS.join(', ')}`);
    else if (e.agreement === 'thought' && !THOUGHT_REASONS.includes(e.why as (typeof THOUGHT_REASONS)[number])) problems.push(`${at} needs thought, so why must be one of ${THOUGHT_REASONS.join(', ')}`);
    else if (e.agreement === 'easy' && e.why !== undefined) problems.push(`${at} names why it needs thought, so its agreement must be "thought"`);
    for (const key of ['recommendation', 'fact', 'link']) if (!text(e[key])) problems.push(`${at} has no ${key}`);
  });
  return problems;
}

/** The contracts forger validates itself, as pure functions. The others are validated by the loop's validators. */
const VALIDATORS: Partial<Record<ContractName, (value: unknown, facts: ContractFacts) => string[]>> = {
  decisions: v => decisions(v),
  glossary_entries: glossaryEntries,
  wireframe,
  concepts,
  tests_written: testsWritten,
  diagnosis,
  review_findings: reviewFindings,
  risk_report: v => riskReport(v),
  retro_proposals: v => retroProposals(v),
  critique,
  triage,
  decision_view: decisionView,
};

export interface ContractResult {
  ok: boolean;
  problems: string[];
}

/** Validates a parsed result. A contract this module does not own is a problem, not a pass. */
export function validateContract(contract: ContractName, value: unknown, facts: ContractFacts): ContractResult {
  const validator = VALIDATORS[contract];
  if (!validator) return {ok: false, problems: [`contract ${contract} is validated by the loop, not here`]};
  const problems = validator(value, facts);
  return {ok: problems.length === 0, problems};
}
