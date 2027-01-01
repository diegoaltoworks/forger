/**
 * The pure half of `check budgets`: the config, the baseline, and the verdicts
 * that compare a measured number with the recorded one. A number may only move
 * the good way; the I/O lives in run.ts.
 */

import type {Gap} from '../gaps';
import type {Finding} from '../waivers';

export const BUDGETS_PATH = '.forger/budgets.json';
export const BUDGETS_BASELINE_PATH = '.forger/budgets-baseline.json';
const BUDGET_OPINION = 'testing.budget-ratchet';

/** `down`: smaller is better. `up`: larger is better. */
export type BudgetDirection = 'down' | 'up';

export interface Budget {
  name: string;
  /** Prints one number on its last line; for a set, one `key number` line per member. */
  command: string;
  direction: BudgetDirection;
  /** Makes the budget a set: prints one member key per line. */
  members?: string;
}

const TOTAL = 'total';

export type BudgetBaseline = Record<string, number>;

export class BudgetsConfigError extends Error {
  constructor(path: string, problem: string) {
    super(`${path}: ${problem}`);
  }
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function objectOf(raw: string, path: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BudgetsConfigError(path, 'is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new BudgetsConfigError(path, 'must be an object');
  return parsed as Record<string, unknown>;
}

function parseBudget(raw: unknown, index: number): Budget {
  const at = `budgets[${index}]`;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new BudgetsConfigError(BUDGETS_PATH, `${at} must be an object`);
  const obj = raw as Record<string, unknown>;
  if (!isText(obj.name)) throw new BudgetsConfigError(BUDGETS_PATH, `${at} needs a "name"`);
  const label = `${at} ("${obj.name.trim()}")`;
  if (!isText(obj.command)) throw new BudgetsConfigError(BUDGETS_PATH, `${label} needs a "command"`);
  if (obj.direction !== 'down' && obj.direction !== 'up') {
    throw new BudgetsConfigError(BUDGETS_PATH, `${label} needs a "direction" of "down" (smaller is better) or "up"`);
  }
  const budget: Budget = {name: obj.name.trim(), command: obj.command.trim(), direction: obj.direction};
  if (obj.members === undefined) return budget;
  if (!isText(obj.members)) throw new BudgetsConfigError(BUDGETS_PATH, `${label} needs "members" to be a command`);
  return {...budget, members: obj.members.trim()};
}

export function parseBudgets(raw: string): Budget[] {
  const obj = objectOf(raw, BUDGETS_PATH);
  if (!Array.isArray(obj.budgets)) throw new BudgetsConfigError(BUDGETS_PATH, '"budgets" must be a list');
  const budgets = obj.budgets.map(parseBudget);
  const dup = budgets.find((b, i) => budgets.findIndex(o => o.name === b.name) !== i);
  if (dup) throw new BudgetsConfigError(BUDGETS_PATH, `two budgets are named "${dup.name}"`);
  for (const set of budgets.filter(b => b.members !== undefined)) {
    const inside = budgets.find(b => b.name.startsWith(`${set.name}/`));
    if (inside) throw new BudgetsConfigError(BUDGETS_PATH, `"${inside.name}" takes a name the set "${set.name}" records its members under`);
  }
  return budgets;
}

export function parseBudgetBaseline(raw: string): BudgetBaseline {
  const obj = objectOf(raw, BUDGETS_BASELINE_PATH);
  const out: BudgetBaseline = {};
  for (const [name, value] of Object.entries(obj)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new BudgetsConfigError(BUDGETS_BASELINE_PATH, `"${name}" must be a number`);
    out[name] = value;
  }
  return out;
}

export function renderBudgetBaseline(baseline: BudgetBaseline): string {
  const sorted = Object.fromEntries(Object.entries(baseline).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

/** The direction of each budget, for the guard that reads the baseline; a set's key ends in `/` and covers its members and total. */
export function directionsOf(budgets: Budget[]): Record<string, BudgetDirection> {
  return Object.fromEntries(budgets.map(b => [b.members === undefined ? b.name : `${b.name}/`, b.direction]));
}

/** The direction that holds one recorded number of the baseline. */
export function directionFor(directions: Record<string, BudgetDirection>, recorded: string): BudgetDirection | undefined {
  if (Object.hasOwn(directions, recorded)) return directions[recorded];
  const set = Object.keys(directions).find(k => k.endsWith('/') && recorded.startsWith(k));
  return set === undefined ? undefined : directions[set];
}

/** The name a set's total is recorded under. */
function totalName(set: string): string {
  return `${set}/${TOTAL}`;
}

/** The member keys a set has a recorded number for. */
export function recordedMembers(set: string, baseline: BudgetBaseline): string[] {
  const prefix = `${set}/`;
  return Object.keys(baseline)
    .filter(k => k.startsWith(prefix) && k !== totalName(set))
    .map(k => k.slice(prefix.length));
}

const exact = (n: number): number => Number(n.toPrecision(12));

/** A recorded total without the numbers of members that are gone, so a removal is neither worse nor headroom. */
export function totalWithout(total: number, removed: number[]): number {
  return exact(removed.reduce((sum, n) => sum - n, total));
}

const EXIT_MARK = 'forger-budget-exit:';
const TAIL_LINES = 5;

/** The command run through a shell that reports its exit status in the output. */
export function measureShellCommand(command: string): string {
  return `(
${command}
) 2>&1; printf '\\n${EXIT_MARK}%s\\n' "$?"`;
}

export type Measure = {ok: true; value: number} | {ok: false; reason: string};

/** The output of a command that exited 0, or why it did not. */
function bodyOf(output: string): {ok: true; body: string} | {ok: false; reason: string} {
  const at = output.lastIndexOf(EXIT_MARK);
  const body = (at < 0 ? output : output.slice(0, at)).trim();
  const tail = body.split('\n').slice(-TAIL_LINES).join('\n');
  const code = at < 0 ? null : Number(output.slice(at + EXIT_MARK.length).trim());
  if (code !== 0) return {ok: false, reason: `the command ${code === null || Number.isNaN(code) ? 'did not report a status' : `exited ${code}`}${tail ? `\n${tail}` : ''}`};
  return {ok: true, body};
}

/** The number on the last line of a command's output, or why there is none. */
export function measureOf(output: string): Measure {
  const run = bodyOf(output);
  if (!run.ok) return run;
  const last = run.body.split('\n').pop()?.trim() ?? '';
  const value = last === '' ? NaN : Number(last);
  if (!Number.isFinite(value)) return {ok: false, reason: `the last line of its output is not a number: "${last}"`};
  return {ok: true, value};
}

/** Like measureShellCommand, but a set's output is all keys and numbers, so stderr is shown only when the command fails. */
export function listShellCommand(command: string): string {
  return `forger_err=$(mktemp)
(
${command}
) 2>"$forger_err"; forger_status=$?; [ "$forger_status" -eq 0 ] || tail -n ${TAIL_LINES} "$forger_err"; rm -f "$forger_err"; printf '\\n${EXIT_MARK}%s\\n' "$forger_status"`;
}

export type Listing = {ok: true; members: string[]} | {ok: false; reason: string};

const linesOf = (body: string): string[] => body.split('\n').map(l => l.trim()).filter(l => l !== '');

/** The member keys a set's `members` command printed. No key is a failure: an empty population would pass anything. */
export function membersOf(output: string): Listing {
  const run = bodyOf(output);
  if (!run.ok) return run;
  const members = [...new Set(linesOf(run.body))];
  if (members.length === 0) return {ok: false, reason: 'the members command listed no member'};
  if (members.includes(TOTAL)) return {ok: false, reason: `a member is named "${TOTAL}", the name the set's total is recorded under`};
  return {ok: true, members};
}

export type SetMeasure = {ok: true; members: string[]; values: Map<string, number>; bad: string[]} | {ok: false; reason: string};

/** A set's `key number` lines; `bad` holds each line that is not one, or repeats a key. */
export function setMeasureOf(members: Listing, output: string): SetMeasure {
  if (!members.ok) return members;
  const run = bodyOf(output);
  if (!run.ok) return run;
  const values = new Map<string, number>();
  const bad: string[] = [];
  for (const line of linesOf(run.body)) {
    const [, key, text] = /^(.*\S)\s+(\S+)$/.exec(line) ?? [];
    const value = Number(text);
    if (key === undefined || !Number.isFinite(value) || values.has(key)) bad.push(line);
    else values.set(key, value);
  }
  return {ok: true, members: members.members, values, bad};
}

/** The sum over every listed member; null while one has no number. */
export function setTotal(measure: SetMeasure): number | null {
  if (!measure.ok || measure.bad.length > 0) return null;
  let sum = 0;
  for (const key of measure.members) {
    const value = measure.values.get(key);
    if (value === undefined) return null;
    sum += value;
  }
  return exact(sum);
}

/** True when `value` is worse than `baseline` for the direction; equal is not worse. */
export function isWorse(direction: BudgetDirection, value: number, baseline: number): boolean {
  return direction === 'down' ? value > baseline : value < baseline;
}

const finding = (rule: string, detail: string): Finding => ({file: BUDGETS_BASELINE_PATH, line: 1, rule, opinion: BUDGET_OPINION, detail});

export interface BudgetVerdict {
  findings: Finding[];
  gaps: Gap[];
}

/** One budget against its measurement and recorded number. */
export function judgeBudget(budget: Budget, measure: Measure, baseline: number | undefined): BudgetVerdict {
  if (!measure.ok) return {findings: [finding('budget-unmeasurable', `budget "${budget.name}" could not be measured: ${measure.reason}`)], gaps: []};
  if (baseline === undefined) {
    return {
      findings: [],
      gaps: [
        {
          file: BUDGETS_BASELINE_PATH,
          opinion: BUDGET_OPINION,
          modality: 'SHOULD',
          detail: `budget "${budget.name}" has no recorded number (it measures ${measure.value}); run "check budgets --update"`,
        },
      ],
    };
  }
  if (isWorse(budget.direction, measure.value, baseline)) return {findings: [worse(budget.name, budget.direction, measure.value, baseline)], gaps: []};
  return {findings: [], gaps: []};
}

const gap = (detail: string): Gap => ({file: BUDGETS_BASELINE_PATH, opinion: BUDGET_OPINION, modality: 'SHOULD', detail});

const recordedIn = (baseline: BudgetBaseline, name: string): number | undefined => (Object.hasOwn(baseline, name) ? baseline[name] : undefined);

function worse(name: string, direction: BudgetDirection, value: number, baseline: number): Finding {
  const way = direction === 'down' ? 'above' : 'below';
  return finding('budget-worse', `budget "${name}" is ${value}, ${way} its recorded ${baseline} (${direction} is better)`);
}

/** The recorded total over the members still listed, and the recorded numbers of the ones that are not. */
function setRecords(budget: Budget, listed: string[], baseline: BudgetBaseline) {
  const removed = recordedMembers(budget.name, baseline).filter(k => !listed.includes(k));
  const total = recordedIn(baseline, totalName(budget.name));
  const held = total === undefined ? undefined : totalWithout(total, removed.map(k => baseline[`${budget.name}/${k}`] ?? 0));
  return {removed: removed.map(k => `${budget.name}/${k}`), total: held};
}

/** One set against its members, their measurements and the recorded numbers. */
export function judgeSet(budget: Budget, measure: SetMeasure, baseline: BudgetBaseline): BudgetVerdict {
  if (!measure.ok) return {findings: [finding('budget-unmeasurable', `budget "${budget.name}" could not be measured: ${measure.reason}`)], gaps: []};
  const findings: Finding[] = [];
  const gaps: Gap[] = [];
  if (measure.bad.length > 0) {
    findings.push(finding('budget-unmeasurable', `budget "${budget.name}" could not be measured: ${measure.bad.length} line(s) of its output are not one key and one number, or repeat a key, first "${measure.bad[0]}"`));
  }
  for (const key of measure.members) {
    const name = `${budget.name}/${key}`;
    const value = measure.values.get(key);
    const old = recordedIn(baseline, name);
    if (value === undefined) findings.push(finding('budget-member-unmeasured', `budget "${budget.name}" has no measurement for its member "${key}"`));
    else if (old === undefined) gaps.push(gap(`budget "${name}" has no recorded number (it measures ${value}); run "check budgets --update"`));
    else if (isWorse(budget.direction, value, old)) findings.push(worse(name, budget.direction, value, old));
  }
  const sum = setTotal(measure);
  if (sum === null) return {findings, gaps};
  const {total} = setRecords(budget, measure.members, baseline);
  if (total === undefined) gaps.push(gap(`budget "${totalName(budget.name)}" has no recorded number (it measures ${sum}); run "check budgets --update"`));
  else if (isWorse(budget.direction, sum, total)) findings.push(worse(totalName(budget.name), budget.direction, sum, total));
  return {findings, gaps};
}

export interface BudgetUpdate {
  baseline: BudgetBaseline;
  /** Names whose number was written or moved the good way. */
  moved: string[];
  /** One sentence per budget not written: worse than recorded, or not measurable. */
  refused: string[];
  /** Recorded numbers dropped because `members` no longer lists them. */
  removed: string[];
}

/** The baseline after an update: a number is recorded when new or better, never when worse. */
export function updateBaseline(budgets: Budget[], measures: (Measure | SetMeasure)[], baseline: BudgetBaseline): BudgetUpdate {
  const next: BudgetBaseline = {...baseline};
  const moved: string[] = [];
  const refused: string[] = [];
  const removed: string[] = [];
  const write = (name: string, value: number) => {
    if (recordedIn(next, name) === value) return;
    next[name] = value;
    if (!moved.includes(name)) moved.push(name);
  };
  const record = (name: string, direction: BudgetDirection, value: number, old: number | undefined) => {
    if (old !== undefined && isWorse(direction, value, old)) refused.push(`budget "${name}" not updated: ${value} is worse than the recorded ${old} (${direction} is better)`);
    else write(name, value);
  };
  budgets.forEach((b, i) => {
    const m = measures[i];
    if (m === undefined) return;
    if (!m.ok) {
      refused.push(`budget "${b.name}" not updated: ${m.reason}`);
      return;
    }
    if ('value' in m) {
      record(b.name, b.direction, m.value, recordedIn(baseline, b.name));
      return;
    }
    const records = setRecords(b, m.members, baseline);
    for (const name of records.removed) delete next[name];
    removed.push(...records.removed);
    // The record loses a removed member's number even when the new sum is refused below.
    if (records.removed.length > 0 && records.total !== undefined) write(totalName(b.name), records.total);
    if (m.bad.length > 0) refused.push(`budget "${b.name}": a line of its output is not one key and one number: "${m.bad[0]}"`);
    for (const key of m.members) {
      const name = `${b.name}/${key}`;
      const value = m.values.get(key);
      if (value === undefined) refused.push(`budget "${name}" not updated: it has no measurement`);
      else record(name, b.direction, value, recordedIn(baseline, name));
    }
    const sum = setTotal(m);
    if (sum !== null) record(totalName(b.name), b.direction, sum, records.total);
  });
  return {baseline: next, moved, refused, removed};
}
