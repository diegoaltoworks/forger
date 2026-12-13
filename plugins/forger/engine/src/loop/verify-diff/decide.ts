/**
 * Which files of a unified diff the verifier does not read, and the one line it
 * gets for each. Pure.
 */

import {globToRegExp} from '../../checks';

export interface DiffFile {
  /** The path after the change; the old path for a deletion. */
  path: string;
  /** The path before the change; differs from `path` for a rename. */
  from: string;
  added: boolean;
  deleted: boolean;
  binary: boolean;
}

/** git wraps a path with unusual bytes in quotes with C escapes. */
function unquoted(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"')) return path;
  const named: Record<string, string> = {t: '\t', n: '\n', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v'};
  const parts = path.slice(1, -1).match(/\\[0-7]{3}|\\.|[^\\]+/g) ?? [];
  const bytes = parts.map(p => {
    if (p.charAt(0) !== '\\') return Buffer.from(p);
    return p.length === 4 ? Buffer.from([parseInt(p.slice(1), 8)]) : Buffer.from(named[p.charAt(1)] ?? p.charAt(1));
  });
  return Buffer.concat(bytes).toString('utf-8');
}

/** The file one `diff --git` section is about; null when no path can be read, so the section is kept. */
export function diffFile(section: string): DiffFile | null {
  const hunk = section.search(/^@@/m);
  const head = hunk === -1 ? section : section.slice(0, hunk);
  const line = (re: RegExp): string | null => {
    const found = re.exec(head)?.[1];
    return found === undefined ? null : unquoted(found.replace(/\t$/, ''));
  };
  const side = (marker: '---' | '\\+\\+\\+'): string | null => {
    const found = line(new RegExp(`^${marker} (.+)$`, 'm'));
    return found === null || found === '/dev/null' ? null : found.slice(2);
  };
  // Without a rename, a binary or mode-only section names its path in the header alone, twice.
  const same = /^diff --git a\/(.*) b\/\1$/m.exec(head)?.[1] ?? line(/^diff --git ("a\/(?:\\.|[^"\\])*") /m)?.slice(2) ?? null;
  const from = line(/^(?:rename|copy) from (.+)$/m) ?? side('---') ?? same;
  const to = line(/^(?:rename|copy) to (.+)$/m) ?? side('\\+\\+\\+') ?? same;
  const path = to ?? from;
  if (path === null) return null;
  return {
    path,
    from: from ?? path,
    added: /^new file mode /m.test(head),
    deleted: /^deleted file mode /m.test(head),
    binary: /^(Binary files .* differ|GIT binary patch)$/m.test(head),
  };
}

export interface Sizes {
  before: string;
  after: string;
}

/**
 * The diff with every binary file, and every file matching a glob, replaced by
 * one line; every other section is as it was.
 */
export function summariseDiff(diff: string, globs: string[], sizes: (file: DiffFile) => Sizes): {diff: string; summarised: string[]} {
  const matchers = globs.map(globToRegExp);
  const summarised: string[] = [];
  const sections = diff.split(/^(?=diff --git )/m).map(section => {
    if (!section.startsWith('diff --git ')) return section;
    const file = diffFile(section);
    if (!file) return section;
    const generated = matchers.some(re => re.test(file.path));
    if (!generated && !file.binary) return section;
    summarised.push(file.path);
    const {before, after} = sizes(file);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: a control character in a path is what needs quoting
    const name = /[\x00-\x1f]/.test(file.path) ? JSON.stringify(file.path) : file.path;
    return `${name}: changed, content not shown (${file.binary ? 'binary' : 'generated'}), size before ${before}, after ${after}\n`;
  });
  return {diff: sections.join(''), summarised};
}
