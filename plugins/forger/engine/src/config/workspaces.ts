/**
 * Where a repository's workspace packages are, from the root package.json and
 * pnpm-workspace.yaml. A pattern is a directory or `<dir>/*`; any other glob is
 * returned as unread, so a caller can say what it did not look at.
 */

import {existsSync, readdirSync, readFileSync, statSync} from 'fs';
import {join} from 'path';

export interface Workspaces {
  /** Relative to the root, `/`-separated, sorted. */
  dirs: string[];
  /** Patterns that were not expanded. */
  unread: string[];
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function expand(root: string, pattern: string): string[] | null {
  const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
  if (clean === '' || clean.startsWith('!')) return [];
  if (clean.startsWith('/') || clean.split('/').includes('..')) return null;
  if (!clean.includes('*')) return isDir(join(root, clean)) ? [clean] : [];
  if (!/^[^*]+\/\*$/.test(clean)) return null;
  const parent = clean.slice(0, -2);
  if (!isDir(join(root, parent))) return [];
  return readdirSync(join(root, parent))
    .filter(n => !n.startsWith('.') && n !== 'node_modules' && isDir(join(root, parent, n)))
    .map(n => `${parent}/${n}`);
}

function pnpmPatterns(text: string): string[] {
  const out: string[] = [];
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^packages\s*:/.test(line)) inPackages = true;
    else if (/^\S/.test(line)) inPackages = false;
    else if (inPackages) {
      const m = /^\s*-\s*['"]?([^'"#\s]+)['"]?/.exec(line);
      if (m?.[1] !== undefined) out.push(m[1]);
    }
  }
  return out;
}

function manifestPatterns(root: string): string[] {
  try {
    const ws = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')) as {workspaces?: unknown} | null)?.workspaces;
    const list = Array.isArray(ws) ? ws : ws && typeof ws === 'object' ? (ws as {packages?: unknown}).packages : undefined;
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

export function readWorkspaces(root: string): Workspaces {
  const pnpm = join(root, 'pnpm-workspace.yaml');
  const patterns = [...manifestPatterns(root), ...(existsSync(pnpm) ? pnpmPatterns(readFileSync(pnpm, 'utf-8')) : [])];
  const expanded = patterns.map(pattern => ({pattern, dirs: expand(root, pattern)}));
  return {
    dirs: [...new Set(expanded.flatMap(e => e.dirs ?? []))].sort(),
    unread: [...new Set(expanded.filter(e => e.dirs === null).map(e => e.pattern))],
  };
}
