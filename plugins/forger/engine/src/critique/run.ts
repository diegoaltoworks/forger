/**
 * `critique --pr N`: after a change the audience sees, a fresh-context critic
 * says which version of the captures is closer to the verbatim brief; findings above the threshold are
 * filed as tickets and the rest are reported. A critique never blocks a merge.
 * Everything that touches the world sits behind the injected runner, agent and
 * tracker.
 */

import {copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'fs';
import {dirname, join} from 'path';

import type {Tier} from '../config';
import {contractSuffix, NO_FACTS, validateContract} from '../pipeline';
import {dropCheckout, makeScratch} from '../loop';
import type {AgentRunner, CommandRunner} from '../ports';
import {
  briefFrom,
  buildCritiqueInput,
  frameImages,
  isVisualChange,
  planComparison,
  settle,
  splitFindings,
  ticketFor,
  worseFindings,
  type Comparison,
  type Critique,
  type CritiquePrompt,
  type Finding,
  type Severity,
  type Versions,
} from './critique';

export const RESULT_FILE = 'critique.json';

/** The project's tracker: where findings become tickets and where the change's own tickets are read. */
export interface CritiqueTracker {
  ticketText(issue: number): string;
  /** Returns a handle (an issue URL). */
  fileTicket(title: string, body: string): string;
}

export interface CritiqueOptions {
  pr: number;
  /** Run even when the change touches no visual path (the supervisor asks on demand). */
  force: boolean;
  threshold: Severity;
  /** Globs of what the audience sees; the captures directory always counts. */
  visualPaths: string[];
  /** Directory holding the critique records. */
  recordsDir: string;
  /** Where the disposable checkout is made: under the state directory, never the system temp folder. */
  tmpDir: string;
  tier: Tier;
  model: string;
  /** The command the harness is asked to run; it carries the critic's prompt. */
  critiqueCommand: string;
  /** The engine's plugin root, given to the critic's session. */
  pluginRoot?: string | undefined;
  timeoutMinutes: number;
  killGraceSeconds: number;
  /** Each question is a fresh session, and a harness refuses a session id twice. */
  newSessionId: () => string;
  now?: () => Date;
}

export type CritiqueResult =
  | {status: 'skipped'; pr: number; reason: string}
  | {status: 'invalid'; pr: number; head: string; problems: string[]}
  | {status: 'critiqued'; pr: number; head: string; at: string; compared: Versions | null; dimensions: Comparison[]; filed: Array<Finding & {ticket: string}>; reported: Finding[]};

const CAPTURE_DIR = 'docs/screenshots/';
/** Where the two versions are laid out in the disposable checkout, under names that do not say which is older. */
const VERSIONS_DIR = 'critique-versions';
const CAPTURE_FILE = /\.(png|jpe?g|gif|webp|webm|mp4)$/i;

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

const lines = (out: string): string[] => out.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

function critiqueFile(dir: string, pr: number, head: string): string {
  return join(dir, `pr-${pr}-${head}.json`);
}

export async function critiquePr(run: CommandRunner, agent: AgentRunner, tracker: CritiqueTracker, opts: CritiqueOptions): Promise<CritiqueResult> {
  const {pr} = opts;
  const changed = lines(run(`gh pr diff ${pr} --name-only`));
  if (!opts.force && !isVisualChange(changed, opts.visualPaths)) {
    return {status: 'skipped', pr, reason: 'the change touches no path the audience sees'};
  }
  const view = JSON.parse(run(`gh pr view ${pr} --json headRefOid,baseRefOid,baseRefName,body,closingIssuesReferences`)) as PrView;
  const head = view.headRefOid;
  if (!head || !view.baseRefOid || !view.baseRefName) throw new Error(`cannot read PR #${pr}`);

  run(`git fetch origin pull/${pr}/head`);
  run(`git fetch origin ${shellQuote(view.baseRefName)}`);
  const base = run(`git merge-base ${view.baseRefOid} ${head}`).trim();
  const dir = makeScratch(opts.tmpDir, `critique-${pr}-`);
  try {
    run(`git worktree add --detach ${shellQuote(dir)} ${head}`);
    const git = (args: string): string[] => lines(run(`git -C ${shellQuote(dir)} ${args}`));
    const plans = git(`ls-files 'docs/plan*.md'`);
    const brief = plans.map(p => briefFrom(readFileSync(join(dir, p), 'utf-8'))).find(b => b !== null) ?? null;
    if (brief === null) return {status: 'skipped', pr, reason: 'no plan doc holds a verbatim brief, so there is nothing to judge against'};
    const captures = git(`ls-files ${shellQuote(CAPTURE_DIR)}`).filter(c => CAPTURE_FILE.test(c));
    if (captures.length === 0) return {status: 'skipped', pr, reason: `no capture under ${CAPTURE_DIR} to look at; run screenshot first`};

    const issues = (view.closingIssuesReferences ?? []).map(i => i.number);
    const texts = [view.body ?? '', ...issues.map(n => tracker.ticketText(n))];
    const frames = frameImages(git(`ls-files 'docs/design/'`), texts, issues);
    const versions = planComparison({
      captures,
      changed: git(`diff --name-only ${base} ${head} -- ${shellQuote(CAPTURE_DIR)}`),
      onBase: git(`ls-tree -r --name-only ${base} -- ${shellQuote(CAPTURE_DIR)}`),
      frames,
    });
    const asked = {run, agent, opts, dir};

    if (versions === null) {
      const only = await ask(asked, {brief, frames, look: {captures}}, false);
      if ('problems' in only) return {status: 'invalid', pr, head, problems: only.problems};
      return finish(tracker, opts, head, null, [], only.findings);
    }
    const answers: Critique[] = [];
    for (const swapped of [false, true]) {
      const [a, b] = layOut(run, dir, base, versions, swapped);
      const answer = await ask(asked, {brief, frames, look: {a, b}}, true);
      if ('problems' in answer) return {status: 'invalid', pr, head, problems: answer.problems};
      answers.push(answer);
    }
    const [first, second] = answers as [Critique, Critique];
    const dimensions = settle(first.dimensions, second.dimensions);
    return finish(tracker, opts, head, versions, dimensions, worseFindings(dimensions, versions, pr));
  } finally {
    dropCheckout(run, dir);
  }
}

interface PrView {
  headRefOid?: string;
  baseRefOid?: string;
  baseRefName?: string;
  body?: string;
  closingIssuesReferences?: Array<{number: number}>;
}

/** Writes the two versions side by side and returns their paths as A and B. */
function layOut(run: CommandRunner, dir: string, base: string, versions: Versions, swapped: boolean): [string[], string[]] {
  rmSync(join(dir, VERSIONS_DIR), {recursive: true, force: true});
  const place = (side: string, path: string): string => {
    const to = `${VERSIONS_DIR}/${side}/${path.replace(/^docs\//, '')}`;
    mkdirSync(dirname(join(dir, to)), {recursive: true});
    return to;
  };
  const [beforeSide, afterSide] = swapped ? ['b', 'a'] : ['a', 'b'];
  const before = versions.before.map(s => {
    const to = place(beforeSide as string, s.path);
    // A shell redirect, since the runner returns text and a capture is binary.
    if (s.from === 'base') run(`git -C ${shellQuote(dir)} show ${shellQuote(`${base}:${s.path}`)} > ${shellQuote(join(dir, to))}`);
    else copyFileSync(join(dir, s.path), join(dir, to));
    return to;
  });
  const after = versions.after.map(path => {
    const to = place(afterSide as string, path);
    copyFileSync(join(dir, path), join(dir, to));
    return to;
  });
  return swapped ? [after, before] : [before, after];
}

interface Asked {
  agent: AgentRunner;
  opts: CritiqueOptions;
  dir: string;
}

/** One question to a fresh critic, retried once with the problems of a broken answer. */
async function ask({agent, opts, dir}: Asked, prompt: Omit<CritiquePrompt, 'suffix' | 'problems'>, comparing: boolean): Promise<Critique | {problems: string[]}> {
  const resultPath = join(dir, RESULT_FILE);
  const suffix = contractSuffix('critique', resultPath);
  const facts = {...NO_FACTS, fileExists: (p: string) => existsSync(join(dir, p))};
  let problems: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    rmSync(resultPath, {force: true});
    await agent.run({
      prompt: buildCritiqueInput({...prompt, suffix, problems}),
      sessionId: opts.newSessionId(),
      tier: opts.tier,
      model: opts.model,
      workerCommand: opts.critiqueCommand,
      pluginRoot: opts.pluginRoot,
      cwd: dir,
      timeoutMinutes: opts.timeoutMinutes,
      killGraceSeconds: opts.killGraceSeconds,
    });
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(resultPath, 'utf-8'));
    } catch {
      problems = [`${RESULT_FILE} was not written as valid JSON`];
      continue;
    }
    const checked = validateContract('critique', value, facts);
    if (!checked.ok) problems = checked.problems;
    else if (comparing && (value as Critique).dimensions.length === 0) problems = ['critique.dimensions is empty: compare version A with version B on each dimension'];
    else return value as Critique;
  }
  return {problems};
}

function finish(tracker: CritiqueTracker, opts: CritiqueOptions, head: string, compared: Versions | null, dimensions: Comparison[], findings: Finding[]): CritiqueResult {
  const {file, report} = splitFindings(findings, opts.threshold);
  const filed = file.map(f => {
    const t = ticketFor(f, opts.pr);
    return {...f, ticket: tracker.fileTicket(t.title, t.body)};
  });
  const result: CritiqueResult = {status: 'critiqued', pr: opts.pr, head, at: (opts.now?.() ?? new Date()).toISOString(), compared, dimensions, filed, reported: report};
  mkdirSync(opts.recordsDir, {recursive: true});
  writeFileSync(critiqueFile(opts.recordsDir, opts.pr, head), JSON.stringify(result, null, 2) + '\n');
  return result;
}
