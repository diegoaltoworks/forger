/**
 * `check structure`: the shape of the tree as a check. Folder size, files that
 * share a first word, names that repeat their folder, frozen folders and files
 * that only re-export. Every rule is pure over a list of paths and a reader for
 * file text; the I/O lives in structure-check.ts and the ratchet in baseline.ts.
 */

import {globToRegExp, type Finding} from '../waivers';
import type {StructureConfig} from './config';
import {observeImports} from './imports';

export type StructureRule =
  | 'structure.folder-size'
  | 'structure.prefix-cluster'
  | 'structure.name-repeats-folder'
  | 'structure.frozen-folder'
  | 'structure.shim'
  | 'structure.server-guard'
  | 'structure.client-imports-server'
  | 'structure.boundary'
  | 'structure.cycle';

/** One thing the rules saw. Folder rules carry the folder as `path`; file rules carry the file. */
export interface Observation {
  rule: StructureRule;
  path: string;
  message: string;
  /** structure.folder-size: the source files at the folder's top level. */
  count?: number;
  /** structure.prefix-cluster: the shared first word and the files that share it. */
  prefix?: string;
  files?: string[];
  /** Import rules: the line of the import, 1 for a whole-file finding. Not recorded in the baseline. */
  line?: number;
  /** Import rules: what distinguishes two findings in one file (the specifier, or the cycle). */
  key?: string;
}

export function toFinding(o: Observation): Finding {
  return {file: o.path, line: o.line ?? 1, rule: o.rule, opinion: o.rule, detail: o.message};
}

const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const stemOf = (name: string): string => (name.includes('.') ? name.slice(0, name.indexOf('.')) : name);
const extOf = (name: string): string => (name.includes('.') ? name.slice(name.lastIndexOf('.')) : '');

/** The first word of a file name, split at `-`, `_`, `.` or a lower-to-upper case change. */
export function firstWord(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .split(/[-_.]/)[0]
    ?.toLowerCase() ?? '';
}

export interface SourceSplit {
  sources: string[];
  tests: string[];
}

export function sourceFiles(paths: string[], config: StructureConfig): SourceSplit {
  const ignore = config.ignore.map(globToRegExp);
  const tests = config.test_patterns.map(globToRegExp);
  const out: SourceSplit = {sources: [], tests: []};
  for (const p of paths) {
    if (!config.source_extensions.includes(extOf(baseOf(p))) || ignore.some(re => re.test(p))) continue;
    (tests.some(re => re.test(p)) ? out.tests : out.sources).push(p);
  }
  return out;
}

const SHIM_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const REEXPORT = /export\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s+['"][^'"]+['"]\s*;?/g;

/** True when every statement of the text re-exports from another module; a file with no statements is not a shim. */
export function isShim(text: string): boolean {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  if (code.trim() === '') return false;
  return code.replace(REEXPORT, '').trim() === '';
}

function groupByFolder(files: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of files) out.set(dirOf(f), [...(out.get(dirOf(f)) ?? []), f]);
  return out;
}

/** The folder name in singular and plural-stripped form, so `stops/stopForm.ts` repeats `stops`. */
function folderStems(folder: string): string[] {
  const name = baseOf(folder).toLowerCase();
  return name.length > 3 && name.endsWith('s') ? [name, name.slice(0, -1)] : [name];
}

function repeatsFolder(file: string): boolean {
  const folder = dirOf(file);
  if (folder === '') return false;
  const stem = stemOf(baseOf(file));
  return folderStems(folder).some(s => {
    if (stem.length <= s.length || !stem.toLowerCase().startsWith(s)) return false;
    return /[-_]|[A-Z]/.test(stem[s.length] ?? '');
  });
}

export function observe(paths: string[], config: StructureConfig, read: (path: string) => string): Observation[] {
  const {sources} = sourceFiles(paths, config);
  const entry = config.entry_files.map(globToRegExp);
  const isEntry = (p: string) => entry.some(re => re.test(baseOf(p)));
  const frozen = config.frozen.map(globToRegExp);
  const out: Observation[] = [];

  for (const [folder, files] of groupByFolder(sources)) {
    const where = folder === '' ? '.' : folder;
    if (files.length > config.folder_limit) {
      out.push({
        rule: 'structure.folder-size',
        path: where,
        count: files.length,
        message: `${where} holds ${files.length} source files at its top level (limit ${config.folder_limit}); group them into folders by feature`,
      });
    }
    const byWord = new Map<string, string[]>();
    for (const f of files.filter(f => !isEntry(f))) {
      const w = firstWord(stemOf(baseOf(f)));
      byWord.set(w, [...(byWord.get(w) ?? []), f]);
    }
    for (const [prefix, group] of byWord) {
      if (group.length < config.prefix_cluster) continue;
      out.push({
        rule: 'structure.prefix-cluster',
        path: where,
        prefix,
        files: group.sort(),
        message: `${group.length} files in ${where} start with "${prefix}"; make "${prefix}" a folder and move them into it`,
      });
    }
    if (frozen.some(re => re.test(where))) {
      for (const f of files) out.push({rule: 'structure.frozen-folder', path: f, message: `${where} is frozen; put ${baseOf(f)} in a folder that is still growing`});
    }
  }
  for (const f of sources) {
    if (repeatsFolder(f)) {
      out.push({rule: 'structure.name-repeats-folder', path: f, message: `${baseOf(f)} repeats its folder's name; drop the "${baseOf(dirOf(f))}" part, the folder already says it`});
    }
    if (!isEntry(f) && SHIM_EXTENSIONS.includes(extOf(baseOf(f))) && isShim(read(f))) {
      out.push({rule: 'structure.shim', path: f, message: `${baseOf(f)} only re-exports from other files; import from the source module and delete it`});
    }
  }
  out.push(...observeImports(sources, config, read));
  return out;
}
