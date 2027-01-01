/**
 * The two checks for work that CI does twice: a job that runs on a pull request
 * and again on the merge push, and two jobs of one event that run the same
 * suite. What cannot be told from the text is taken to run. Pure.
 */

import {posix} from 'path';

import {globToRegExp} from '../waivers';
import type {Workflow} from './reader';
import {SUITE_ONCE_OPINION, TESTED_ONCE_OPINION, observation, type Observation} from './rules';

type Job = Workflow['jobs'][number];
type Step = Job['steps'][number];

interface Placed {
  workflow: Workflow;
  job: Job;
}

/** Events a person or another workflow starts, so two jobs on them are not paid for on every change. */
const ON_DEMAND = new Set(['workflow_call', 'workflow_dispatch']);
const PR_RUN_TYPES = ['opened', 'synchronize', 'reopened', 'ready_for_review'];

/** GitHub's branch filter: patterns apply in order, and a `!` pattern takes a match back. */
function matches(patterns: string[], branch: string): boolean {
  return patterns.reduce((hit, p) => (p.startsWith('!') ? hit && !globToRegExp(p.slice(1)).test(branch) : hit || globToRegExp(p).test(branch)), false);
}

/** True when the workflow answers `event` for `branch`. */
function answers(workflow: Workflow, event: string, branch: string): boolean {
  if (!workflow.events.includes(event)) return false;
  const f = workflow.filters[event] ?? {};
  if (event === 'pull_request' && f.types && !f.types.some(t => PR_RUN_TYPES.includes(t))) return false;
  if (event !== 'push' && event !== 'pull_request') return true;
  if (f.branches) return matches(f.branches, branch);
  if (f.branchesIgnore) return !matches(f.branchesIgnore, branch);
  return !(event === 'push' && f.tags);
}

/** False only when an `if` compares the event or the ref in a way this run cannot satisfy. */
function allows(condition: string, event: string, branch: string): boolean {
  const expression = condition.replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, '$1').trim();
  if (expression === '') return true;
  const holds = (term: string): boolean => {
    const m = /^github\.(event_name|ref)\s*(==|!=)\s*'([^']*)'$/.exec(term.trim());
    if (!m) return true;
    // A pull request runs on its own merge ref, which names no branch.
    const actual = m[1] === 'event_name' ? event : event === 'pull_request' ? 'refs/pull' : `refs/heads/${branch}`;
    return (actual === m[3]) === (m[2] === '==');
  };
  return expression.split('||').some(all => all.split('&&').every(holds));
}

/** The jobs a job waits for, directly and through others. */
function needed(workflow: Workflow, job: Job, seen = new Set<string>()): Job[] {
  return job.needs.flatMap(id => {
    const before = workflow.jobs.find(j => j.id === id);
    if (!before || seen.has(id)) return [];
    seen.add(id);
    return [before, ...needed(workflow, before, seen)];
  });
}

function runs({workflow, job}: Placed, event: string, branch: string): boolean {
  if (!answers(workflow, event, branch) || !allows(job.if, event, branch)) return false;
  // A job is skipped with the job it needs, unless its `if` says otherwise.
  if (/always\(\)|!\s*cancelled\(\)/.test(job.if)) return true;
  return needed(workflow, job).every(j => allows(j.if, event, branch));
}

/** A step that looks up whether this tree already passed. */
function looksUp(step: Step): boolean {
  if (/^fkirc\/skip-duplicate-actions@/.test(step.uses)) return true;
  if (/^actions\/cache(\/restore)?@/.test(step.uses)) return step.with['lookup-only'] === 'true';
  const script = `${step.run}\n${step.with.script ?? ''}`;
  return /\^\{tree\}|check-runs|check-suites|\/statuses\b|commits\/\S+\/status|\bgh run list\b|listWorkflowRuns|listForRef/.test(script);
}

/** A lookup alone saves nothing: a condition must also read its answer. */
function reuses({workflow, job}: Placed): boolean {
  const chain = [job, ...needed(workflow, job)];
  return chain.some(j => j.steps.some(looksUp)) && [job.if, ...job.steps.map(s => s.if)].some(c => c.includes('.outputs.'));
}

const SUITE = /^(tests?|lint|typecheck|type-check|tsc|check)([:._-].*)?$/;
const SCOPE_FLAGS = new Set(['-C', '--prefix', '--cwd', '--dir', '--filter', '-F', '-w', '--workspace', 'workspace']);

/** The package script a command calls, with where it is called and what it is given. */
function suiteOf(command: string, dir: string): {label: string; identity: string} | null {
  const [manager = '', ...words] = command.split(/\s+/);
  if (!/^(npm|pnpm|yarn|bun)$/.test(manager)) return null;
  const scope: string[] = [];
  const takeScope = () => {
    while (words[0]?.startsWith('-') || words[0] === 'workspace') {
      const flag = words.shift() ?? '';
      scope.push(flag);
      if (SCOPE_FLAGS.has(flag)) scope.push(words.shift() ?? '');
    }
  };
  takeScope();
  const explicit = words[0] === 'run' || words[0] === 'run-script';
  if (explicit) {
    words.shift();
    takeScope();
  }
  let [script = '', ...args] = words;
  if (manager === 'npm' && !explicit) {
    if (script !== 'test' && script !== 't') return null;
    script = 'test';
  }
  if (!SUITE.test(script)) return null;
  const where = dir === '.' ? '' : ` in ${dir}`;
  return {label: `"${[...scope, script, ...args].join(' ')}"${where}`, identity: [dir, ...scope, script, ...args].join(' ')};
}

/** The suites a job calls on one event, following `cd` through each script. */
function suites(job: Job, event: string, branch: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const step of job.steps) {
    if (!allows(step.if, event, branch)) continue;
    let dir = posix.normalize(step.dir || '.');
    for (const part of step.run.replace(/\\\n/g, ' ').split(/\n|&&|\|\||[;|]/)) {
      const command = part.trim().replace(/^\(\s*|\s*\)$/g, '').replace(/^(\w+=\S*\s+)+/, '');
      const cd = /^cd\s+["']?([^"'\s]+)["']?$/.exec(command);
      if (cd) dir = posix.join(dir, cd[1] ?? '.');
      const suite = suiteOf(command, dir);
      if (suite) found.set(suite.identity, suite.label);
    }
  }
  return found;
}

const name = ({workflow, job}: Placed): string => `job "${job.id}" of ${workflow.file}`;
const idOf = ({workflow, job}: Placed): string => `${workflow.file}:${job.id}`;

/** The same job in two files: one id, and the same scripts or the same suites. */
function sameJob(a: Job, b: Job, branch: string): boolean {
  if (a.id !== b.id) return false;
  const work = (j: Job) => j.steps.map(s => s.run.trim()).filter(Boolean).join('\n');
  const called = (j: Job) => [...suites(j, 'push', branch).keys()].sort().join('\n');
  return (work(a) !== '' && work(a) === work(b)) || (called(a) !== '' && called(a) === called(b));
}

function testedOnce(all: Placed[], integration: string[]): Observation[] {
  const found = new Map<string, Observation>();
  for (const branch of integration) {
    const onPush = all.filter(p => p.job.steps.length > 0 && runs(p, 'push', branch) && !reuses(p));
    for (const merge of onPush) {
      const first = runs(merge, 'pull_request', branch) ? merge : all.find(p => runs(p, 'pull_request', branch) && !runs(p, 'push', branch) && sameJob(p.job, merge.job, branch));
      if (!first) continue;
      const key = `${idOf(first)} ${idOf(merge)}`;
      if (found.has(key)) continue;
      const detail = `${name(first)} runs on pull_request, and ${first === merge ? 'runs' : name(merge)} again on the push to ${branch}; no step reuses the result, so look up the pull request's result on the push and reuse it`;
      found.set(key, observation(TESTED_ONCE_OPINION, merge.workflow.file, merge.job.line, key, detail));
    }
  }
  return [...found.values()];
}

/** The events on which both jobs run, each with what both call there. */
function shared(a: Placed, b: Placed, integration: string[]): {events: string[]; labels: string[]} {
  const events: string[] = [];
  const labels = new Set<string>();
  for (const event of a.workflow.events) {
    if (ON_DEMAND.has(event) || !b.workflow.events.includes(event)) continue;
    // Jobs of one workflow share its filters, whatever branches they name.
    const branches = a.workflow === b.workflow ? [...integration, ...(a.workflow.filters[event]?.branches ?? [])] : integration;
    for (const branch of branches) {
      if (!runs(a, event, branch) || !runs(b, event, branch)) continue;
      const other = suites(b.job, event, branch);
      const both = [...suites(a.job, event, branch)].filter(([identity]) => other.has(identity));
      if (both.length === 0) continue;
      for (const [, label] of both) labels.add(label);
      events.push(event);
      break;
    }
  }
  return {events, labels: [...labels]};
}

/** Each job is reported against the first that already runs its suite, so three copies are two findings. */
function suiteOnce(all: Placed[], integration: string[]): Observation[] {
  return all.flatMap((later, i) => {
    for (const earlier of all.slice(0, i)) {
      const {events, labels} = shared(earlier, later, integration);
      if (events.length === 0) continue;
      const detail = `${name(earlier)} and ${name(later)} both call ${labels.join(', ')} on ${events.join(' and ')}; run the suite in one job, or pass its result to the other`;
      return [observation(SUITE_ONCE_OPINION, later.workflow.file, later.job.line, `${idOf(earlier)} ${idOf(later)}`, detail)];
    }
    return [];
  });
}

export function repeatFindings(workflows: Workflow[], integration: string[]): Observation[] {
  const all = workflows.flatMap(workflow => workflow.jobs.map(job => ({workflow, job})));
  return [...testedOnce(all, integration), ...suiteOnce(all, integration)];
}
