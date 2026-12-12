/**
 * The docs pack's runnable examples: a fenced block whose info string is
 * `sh run` is run from the repository root, and a following `output` block is
 * the text it must print. Extraction and comparison are pure; running is
 * behind the injected `execute`.
 */

import {DOCS_OPINIONS, splitFences} from './docs-content';
import type {Finding} from '../waivers';

export const EXAMPLES_OPINION = DOCS_OPINIONS.example;

/** The longest an example may run. */
export const EXAMPLE_LIMIT_SECONDS = 30;

export interface Example {
  /** 1-based line of the first line inside the block. */
  line: number;
  command: string;
  /** The text of the `output` block that follows, or null when none does. */
  expected: string | null;
}

export interface ExampleRun {
  exitCode: number;
  output: string;
}

export type ExampleExecutor = (command: string) => ExampleRun;

const trimEnds = (text: string) => text.split('\n').map(l => l.trimEnd()).join('\n').trim();

/** The marked blocks of a page, each with the output block that directly follows it. */
export function extractExamples(text: string): Example[] {
  const {fences} = splitFences(text);
  const out: Example[] = [];
  fences.forEach((f, i) => {
    if (f.info !== 'sh run') return;
    const next = fences[i + 1];
    out.push({line: f.start, command: f.body, expected: next && next.info === 'output' ? next.body : null});
  });
  return out;
}

/** The first line where two texts differ, as `line N: expected "a", got "b"`; null when they match. */
export function firstDifference(expected: string, actual: string): string | null {
  const a = trimEnds(expected).split('\n');
  const b = trimEnds(actual).split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return `line ${i + 1}: expected "${a[i] ?? '(nothing)'}", got "${b[i] ?? '(nothing)'}"`;
  }
  return null;
}

/** Findings for the marked examples of one page. */
export function checkExamples(file: string, text: string, execute: ExampleExecutor): Finding[] {
  const out: Finding[] = [];
  for (const ex of extractExamples(text)) {
    const r = execute(ex.command);
    if (r.exitCode === 124) {
      out.push({file, line: ex.line, rule: 'example-timeout', opinion: EXAMPLES_OPINION, detail: `the example did not finish within ${EXAMPLE_LIMIT_SECONDS}s`});
    } else if (r.exitCode !== 0) {
      out.push({file, line: ex.line, rule: 'example-failed', opinion: EXAMPLES_OPINION, detail: `the example exited ${r.exitCode}`});
    } else if (ex.expected !== null) {
      const diff = firstDifference(ex.expected, r.output);
      if (diff) out.push({file, line: ex.line, rule: 'example-output', opinion: EXAMPLES_OPINION, detail: `the output differs from the block shown after it; ${diff}`});
    }
  }
  return out;
}

/** Runs a command with `sh` from the given directory under the time limit; a command that passes it exits 124. */
export function shellExecutor(run: (cmd: string) => string, cwd: string): ExampleExecutor {
  return command => {
    const b64 = Buffer.from(command).toString('base64');
    const wrapped = `cd '${cwd.replace(/'/g, `'\\''`)}' && { timeout ${EXAMPLE_LIMIT_SECONDS} sh -c "$(printf %s '${b64}' | base64 -d)" 2>&1; printf '\\n@@exit:%s' "$?"; }`;
    const raw = run(wrapped);
    const m = /(?:^|\n)@@exit:(\d+)$/.exec(raw);
    return m ? {exitCode: Number(m[1]), output: raw.slice(0, m.index).replace(/\n$/, '')} : {exitCode: 1, output: raw};
  };
}
