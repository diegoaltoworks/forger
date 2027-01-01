/**
 * The engine's own run of a criterion's `forger check` in the copy. The exit
 * code is the evidence. It is echoed by the command itself, so a runner that
 * never got that far is told apart from a check that failed.
 */

import {MISSING_INPUT_EXIT} from '../../checks';
import type {CopyCommand} from '../copy-command';
import type {CheckedEntry, Criterion} from '../verdict';
import {quote} from '../worktree';
import type {ForgerCheck} from './parse';

export interface CheckRun {
  inCopy: CopyCommand;
  /** The root of the copy. */
  dir: string;
  /** The verifying engine's script; absent when it is not known. */
  engine?: string | undefined;
  /** The pull request's branch: the copy is detached, and a check reads the ticket and body by branch. */
  branch: string;
}

const EXIT = /forger-exit:(\d+)\s*$/;
const MISSING_MODULE = /\b(?:Cannot find (?:module|package)|Module not found)\b/;
const TAIL_LINES = 3;

const tail = (output: string): string => output.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(-TAIL_LINES).join(' | ');

function cannotRun(c: Criterion, check: ForgerCheck, why: string): CheckedEntry {
  return {criterion: c.id, verdict: 'cannot_tell', missing: 'infra', evidence: [], demoted: `the command \`${check.written}\` could not run: ${why}`};
}

/** Null when the check's input report is not written yet, which leaves the criterion to the verifier. */
export async function runForgerCheck(c: Criterion, check: ForgerCheck, run: CheckRun): Promise<CheckedEntry | null> {
  const script = check.script ?? run.engine;
  if (!script) return cannotRun(c, check, 'the path of this engine is not known');
  const missing = quote(`no engine at ${script}`);
  const command = `(test -f ${quote(script)} || { echo ${missing}; exit 127; }; GITHUB_HEAD_REF=${quote(run.branch)} bun ${quote(script)} check ${check.args.join(' ')}) 2>&1; echo "forger-exit:$?"`;
  const {output} = await run.inCopy(command, run.dir);
  const status = EXIT.exec(output)?.[1];
  if (status === undefined) return cannotRun(c, check, tail(output) || 'the runner gave no exit status');
  const code = Number(status);
  const said = tail(output.replace(EXIT, ''));
  if (code === 0) return {criterion: c.id, verdict: 'met', evidence: [{kind: 'command', ref: check.written}]};
  if (code === MISSING_INPUT_EXIT) return null;
  // 126 and above is the shell or a signal, not the check's own answer
  if (code >= 126 || MISSING_MODULE.test(said)) return cannotRun(c, check, `exit ${code}${said ? `: ${said}` : ''}`);
  return {criterion: c.id, verdict: 'not_met', evidence: [{kind: 'command', ref: `${check.written}: exit ${code}${said ? `: ${said}` : ''}`}]};
}
