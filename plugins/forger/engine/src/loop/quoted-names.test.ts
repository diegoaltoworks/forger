import {describe, expect, test} from 'bun:test';
import {mkdtempSync, readdirSync, readFileSync, rmSync, statSync} from 'fs';
import {tmpdir} from 'os';
import {join, relative} from 'path';

import {mergeBase, runGuardsCheck} from '../checks';
import type {CommandRunner} from '../ports';
import {lastCommits, remoteBaseHead, type IterationContext} from './iteration';
import {gatherFacts} from './run-facts';
import {repoTree} from './ticket-size/tree';

const NAME = 'a;b c';
const QUOTED = `'a;b c'`;

function recorder(answer: (cmd: string) => string = () => ''): {run: CommandRunner; seen: string[]} {
  const seen: string[] = [];
  return {seen, run: cmd => (seen.push(cmd), answer(cmd))};
}

describe('a name with a semicolon reaches the shell as one word', () => {
  test('run facts: the base branch and the run branch', () => {
    const {run, seen} = recorder();
    gatherFacts(run, NAME, {baseSha: '', reflogLength: 0}, NAME);
    const joined = seen.join('\n');
    expect(joined).toContain(`git fetch --quiet origin ${QUOTED}`);
    expect(joined).toContain(`git ls-remote --heads origin ${QUOTED}`);
    expect(joined).toContain(`git rev-parse 'origin/a;b c'`);
  });

  test('iteration: the branch log and the base head', () => {
    const {run, seen} = recorder();
    lastCommits(run, NAME);
    remoteBaseHead({gitRunner: run, config: {base_branch: NAME}} as unknown as IterationContext);
    expect(seen).toEqual([`git log -3 --format="%h %s" ${QUOTED}`, `git ls-remote origin 'refs/heads/a;b c'`]);
  });

  test('decisions check: the merge-base ref', () => {
    const {run, seen} = recorder(() => 'abc');
    mergeBase(run, NAME);
    expect(seen).toEqual([`git merge-base ${QUOTED} HEAD`, "git merge-base 'origin/a;b c' HEAD"]);
  });

  test('guards check: the paths of a changed file', () => {
    const root = mkdtempSync(join(tmpdir(), 'forger-quoted-'));
    try {
      const {run, seen} = recorder(cmd => (cmd.startsWith('git merge-base') ? 'abc' : cmd.startsWith('git diff --name-status') ? `M\t${NAME}.test.ts` : ''));
      runGuardsCheck(root, run);
      expect(seen).toContain(`git diff --name-status --no-renames 'abc'`);
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  });

  test('ticket size: the path asked of check-ignore', () => {
    const {run, seen} = recorder();
    repoTree('/nonexistent-root', run).has(NAME);
    expect(seen).toContain(`git check-ignore -q -- ${QUOTED}`);
  });
});

const SRC = join(import.meta.dir, '..');
const NAMED = /branch|path|file/i;
const QUOTING = /\bq\(|quote|\.replace\(\/'\/g/;

const VALIDATED = 'a ticket branch, built by ticketBranch from a validated ticket id';
const CONFIGURED = "the base branch, read from the owner's own config, not from the tracker";
const CONSTANT = 'a constant of the source, never a variable input';

/** An unquoted name that is accepted, with the reason; a new one is quoted instead of listed. */
const ACCEPTED: Array<[file: string, expression: string, reason: string]> = [
  ['cli/recover.ts', 'ticketBranch(ticket)', VALIDATED],
  ['cli/owner/approve.ts', 'ticketBranch(ticket)', VALIDATED],
  ['cli/contract.ts', 'ctx.config.base_branch', CONFIGURED],
  ['cli/supervisor.ts', 'ctx.config.base_branch', CONFIGURED],
  ['supervisor/facts.ts', 'opts.baseBranch', CONFIGURED],
  ['loop/open-pr/update.ts', 'baseBranch', CONFIGURED],
  ['loop/merged.ts', 'baseBranch', CONFIGURED],
  ['loop/verify-diff/base-setting.ts', 'configPath', CONSTANT],
  ['checks/structure/structure-check.ts', 'STRUCTURE_BASELINE_PATH', CONSTANT],
  ['adapters/git-state-store.ts', 'branch', 'the state branch, named by the store itself'],
  ['loop/verify-status.ts', 'protectionPath(branch)', CONFIGURED],
  ['loop/verify-status.ts', 'path', 'the protection API path, built from the configured base branch'],
  ['loop/phases/watch.ts', 'branch', VALIDATED],
  ['loop/worktree.ts', 'branch', VALIDATED],
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(e => {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) return sources(p);
    return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}

function withoutQuoted(line: string): string {
  let out = line;
  for (let at = out.indexOf('${quote('); at !== -1; at = out.indexOf('${quote(')) {
    let depth = 0;
    let end = at + '${quote'.length;
    for (; end < out.length; end++) {
      if (out[end] === '(') depth++;
      else if (out[end] === ')' && --depth === 0) break;
    }
    out = out.slice(0, at) + out.slice(end + 2);
  }
  return out;
}

export function unquotedNames(line: string): string[] {
  if (!/`[^`]*\b(git|gh) [^`]*\$\{/.test(line)) return [];
  const rest = withoutQuoted(line);
  const found: string[] = [];
  const template = /`[^`]*\b(?:git|gh) [^`]*`/g;
  for (const t of rest.match(template) ?? []) {
    for (const m of t.matchAll(/\$\{([^}]*)\}/g)) if (NAMED.test(m[1]!) && !QUOTING.test(m[1]!)) found.push(m[1]!);
  }
  return found;
}

describe('no shell string interpolates an unquoted name', () => {
  test('the scan sees an unquoted name and passes a quoted one', () => {
    expect(unquotedNames('run(`git show ${branch}`)')).toEqual(['branch']);
    expect(unquotedNames('run(`git show ${quote(`${mb}:${path}`)}`)')).toEqual([]);
    expect(unquotedNames('run(`git log ${quote(branch)} -- ${filePath}`)')).toEqual(['filePath']);
  });

  test('every shell string in the engine source quotes its names', () => {
    const open: string[] = [];
    for (const file of sources(SRC)) {
      const rel = relative(SRC, file);
      readFileSync(file, 'utf-8').split('\n').forEach((line, i) => {
        for (const expr of unquotedNames(line)) {
          if (!ACCEPTED.some(([f, e]) => f === rel && e === expr)) open.push(`${rel}:${i + 1} ${expr}`);
        }
      });
    }
    expect(open).toEqual([]);
  });
});
