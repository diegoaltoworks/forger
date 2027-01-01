/**
 * The I/O half of `check budgets`: runs each budget's command through the
 * injected runner and reads or writes the recorded numbers.
 */

import {existsSync, readFileSync, writeFileSync} from 'fs';

import {forgerPath} from '../../config';
import type {CommandRunner} from '../../ports';
import type {Gap} from '../gaps';
import type {Finding} from '../waivers';
import {
  BUDGETS_BASELINE_PATH,
  BUDGETS_PATH,
  judgeBudget,
  judgeSet,
  listShellCommand,
  measureOf,
  membersOf,
  measureShellCommand,
  parseBudgetBaseline,
  parseBudgets,
  renderBudgetBaseline,
  setMeasureOf,
  setTotal,
  updateBaseline,
  type Budget,
  type BudgetBaseline,
  type BudgetUpdate,
  type Listing,
  type Measure,
  type SetMeasure,
} from './budgets';

function loadBudgets(projectRoot: string): Budget[] {
  const file = forgerPath(projectRoot, BUDGETS_PATH);
  return existsSync(file) ? parseBudgets(readFileSync(file, 'utf-8')) : [];
}

function loadBaseline(projectRoot: string): BudgetBaseline {
  const file = forgerPath(projectRoot, BUDGETS_BASELINE_PATH);
  return existsSync(file) ? parseBudgetBaseline(readFileSync(file, 'utf-8')) : {};
}

function measure(budget: Budget, run: CommandRunner): Measure {
  try {
    return measureOf(run(measureShellCommand(budget.command)));
  } catch (e) {
    return {ok: false, reason: `the command could not be run: ${(e as Error).message}`};
  }
}

/** The members a set's `members` command lists now. */
export function listMembers(command: string, run: CommandRunner): Listing {
  try {
    return membersOf(run(listShellCommand(command)));
  } catch (e) {
    return {ok: false, reason: `the command could not be run: ${(e as Error).message}`};
  }
}

function measureSet(budget: Budget, members: string, run: CommandRunner): SetMeasure {
  const listed = listMembers(members, run);
  if (!listed.ok) return listed;
  try {
    return setMeasureOf(listed, run(listShellCommand(budget.command)));
  } catch (e) {
    return {ok: false, reason: `the command could not be run: ${(e as Error).message}`};
  }
}

const measureAny = (budget: Budget, run: CommandRunner): Measure | SetMeasure => (budget.members === undefined ? measure(budget, run) : measureSet(budget, budget.members, run));

/** What one budget measured: a number, or for a set each member's and their sum. A null was not measured. */
export type BudgetNumber = {name: string; value: number | null} | {name: string; members: Record<string, number | null>; total: number | null};

function numberOf(name: string, measured: Measure | SetMeasure): BudgetNumber {
  if ('value' in measured) return {name, value: measured.value};
  if (!measured.ok) return {name, value: null};
  return {name, members: Object.fromEntries(measured.members.map(k => [k, measured.values.get(k) ?? null])), total: setTotal(measured)};
}

export function runBudgetsReport(projectRoot: string, run: CommandRunner): {findings: Finding[]; gaps: Gap[]; budgets: BudgetNumber[]} {
  const baseline = loadBaseline(projectRoot);
  const judged = loadBudgets(projectRoot).map(b => {
    if (b.members === undefined) {
      const measured = measure(b, run);
      return {number: numberOf(b.name, measured), ...judgeBudget(b, measured, baseline[b.name])};
    }
    const measured = measureSet(b, b.members, run);
    return {number: numberOf(b.name, measured), ...judgeSet(b, measured, baseline)};
  });
  return {findings: judged.flatMap(v => v.findings), gaps: judged.flatMap(v => v.gaps), budgets: judged.map(v => v.number)};
}

export function runBudgetsCheck(projectRoot: string, run: CommandRunner): {findings: Finding[]; gaps: Gap[]} {
  const {findings, gaps} = runBudgetsReport(projectRoot, run);
  return {findings, gaps};
}

/** Records new and better numbers; a worse or unmeasurable one is reported and left as it was. */
export function updateBudgetsBaseline(projectRoot: string, run: CommandRunner): BudgetUpdate {
  const budgets = loadBudgets(projectRoot);
  const update = updateBaseline(budgets, budgets.map(b => measureAny(b, run)), loadBaseline(projectRoot));
  if (update.moved.length + update.removed.length > 0) writeFileSync(forgerPath(projectRoot, BUDGETS_BASELINE_PATH), renderBudgetBaseline(update.baseline));
  return update;
}
