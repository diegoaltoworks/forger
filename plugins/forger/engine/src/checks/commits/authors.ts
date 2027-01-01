/**
 * Fails a pull request with a commit whose author is not an allowed account, or
 * with a Co-authored-by line, which a squash merge carries onto the base branch.
 * Reads the answer of the GitHub "list commits on a pull request" endpoint.
 */

import {readFileSync} from 'fs';

export interface PullRequestCommit {
  sha: string;
  /** Null when no account owns the author's email address. */
  author: {login: string} | null;
  commit: {message: string; author: {name: string}};
}

const CO_AUTHOR = /^\s*co-authored-by\s*:/im;

export function authorFindings(commits: PullRequestCommit[], allowed: string[]): string[] {
  return commits.flatMap(c => {
    const name = `${c.sha.slice(0, 12)} ${c.commit.message.split('\n')[0]}`;
    const out: string[] = [];
    if (!c.author) out.push(`${name}: no account matches the author "${c.commit.author.name}"`);
    else if (!allowed.includes(c.author.login)) out.push(`${name}: the author is ${c.author.login}`);
    if (CO_AUTHOR.test(c.commit.message)) out.push(`${name}: the message has a Co-authored-by line`);
    return out;
  });
}

/** `<commits.json> <commits in the pull request> <allowed login>...` */
export function main(argv: string[], print: (line: string) => void): number {
  const [file, total, ...allowed] = argv;
  if (!file || !total || !allowed.length) throw new Error('usage: authors.ts <commits.json> <commit count> <allowed login>...');
  const commits = JSON.parse(readFileSync(file, 'utf-8')) as PullRequestCommit[];
  const findings = authorFindings(commits, allowed);
  // The endpoint stops at a fixed number of commits, so a longer pull request is only partly read.
  if (commits.length !== Number(total)) findings.push(`read ${commits.length} of ${total} commit(s); a commit that is not read cannot pass`);
  for (const f of findings) print(f);
  if (findings.length) print(`allowed authors: ${allowed.join(', ')}. Make each named commit again as one of them, with no Co-authored-by line.`);
  return findings.length ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2), console.log));
