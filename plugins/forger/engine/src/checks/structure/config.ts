/**
 * `.forger/structure.json`: its shape, its defaults and the parser that reads
 * it once at the boundary. Pure.
 */

import {SOURCE_EXTENSIONS} from '../gaps';

export const STRUCTURE_PATH = '.forger/structure.json';

export interface ServerGuard {
  files: string;
  must_import: string;
}

export interface Boundary {
  name: string;
  paths: string[];
  may_import: string[];
  /** Bare package specifiers the group may import; absent means any. */
  external?: string[];
}

export interface StructureConfig {
  source_extensions: string[];
  test_patterns: string[];
  folder_limit: number;
  prefix_cluster: number;
  frozen: string[];
  entry_files: string[];
  ignore: string[];
  server_guards: ServerGuard[];
  client_markers: string[];
  boundaries: Boundary[];
  cycles: boolean;
  review: StructureReviewConfig;
  file_length_indicator: FileLengthIndicator;
  file_length_exempt: FileLengthExemption[];
}

/** Lines past which a file is worth a split-or-keep decision; never a limit. */
interface FileLengthIndicator {
  source: number;
  tests: number;
}

interface FileLengthExemption {
  glob: string;
  reason: string;
}

/** When the loop files a whole-repo structure review; 0 turns a trigger off. */
export interface StructureReviewConfig {
  every_merged: number;
  warnings_over: number;
  /** Where the review writes its document, from the repository root. */
  document: string;
}

export const DEFAULT_REVIEW_DOCUMENT = 'docs/review-code-structure.md';

class StructureConfigError extends Error {
  constructor(problem: string) {
    super(`${STRUCTURE_PATH}: ${problem}`);
  }
}

const DEFAULTS: StructureConfig = {
  source_extensions: SOURCE_EXTENSIONS,
  test_patterns: ['**/*.test.*', '**/*.spec.*', '**/test_*.py', '**/*_test.*', '**/__tests__/**'],
  folder_limit: 15,
  prefix_cluster: 4,
  frozen: [],
  entry_files: ['index.*'],
  ignore: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/vendor/**', '**/generated/**', '**/*.d.ts'],
  server_guards: [],
  client_markers: ['"use client"', "'use client'"],
  boundaries: [],
  cycles: false,
  review: {every_merged: 25, warnings_over: 40, document: DEFAULT_REVIEW_DOCUMENT},
  file_length_indicator: {source: 300, tests: 600},
  file_length_exempt: [],
};

const LISTS = ['source_extensions', 'test_patterns', 'frozen', 'entry_files', 'ignore', 'client_markers'] as const;
const NUMBERS = ['folder_limit', 'prefix_cluster'] as const;

/** Parsed once at the boundary: an unknown key or a wrong type is an error naming the key. */
export function parseStructureConfig(text: string): StructureConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new StructureConfigError('is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new StructureConfigError('must be an object');
  const obj = raw as Record<string, unknown>;
  const known: string[] = [...LISTS, ...NUMBERS, 'server_guards', 'boundaries', 'cycles', 'review', 'file_length_indicator', 'file_length_exempt'];
  for (const key of Object.keys(obj)) if (!known.includes(key)) throw new StructureConfigError(`unknown key "${key}"`);
  const out: StructureConfig = {...DEFAULTS};
  for (const key of LISTS) {
    const v = obj[key];
    if (v === undefined) continue;
    if (!Array.isArray(v) || v.some(s => typeof s !== 'string' || s.trim() === '')) throw new StructureConfigError(`"${key}" must be a list of non-empty strings`);
    out[key] = (v as string[]).map(s => s.trim());
  }
  for (const key of NUMBERS) {
    const v = obj[key];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new StructureConfigError(`"${key}" must be a whole number of at least 1`);
    out[key] = v;
  }
  out.server_guards = parseServerGuards(obj.server_guards);
  out.boundaries = parseBoundaries(obj.boundaries);
  if (obj.cycles !== undefined) {
    if (typeof obj.cycles !== 'boolean') throw new StructureConfigError('"cycles" must be true or false');
    out.cycles = obj.cycles;
  }
  out.review = parseReview(obj.review);
  out.file_length_indicator = parseIndicator(obj.file_length_indicator);
  out.file_length_exempt = parseExempt(obj.file_length_exempt);
  return out;
}

function parseReview(v: unknown): StructureReviewConfig {
  if (v === undefined) return {...DEFAULTS.review};
  const o = objectAt(v, '"review"');
  for (const key of Object.keys(o)) if (key !== 'every_merged' && key !== 'warnings_over' && key !== 'document') throw new StructureConfigError(`unknown key "review.${key}"`);
  const out = {...DEFAULTS.review};
  for (const key of ['every_merged', 'warnings_over'] as const) {
    const n = o[key];
    if (n === undefined) continue;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) throw new StructureConfigError(`"review.${key}" must be a whole number, 0 to turn it off`);
    out[key] = n;
  }
  if (o.document !== undefined) out.document = documentPath(o.document);
  return out;
}

/** The path goes into a shell command and into `git show`, so it is held to plain names inside the repository. */
function documentPath(v: unknown): string {
  if (typeof v !== 'string' || !/^[\w.-]+(\/[\w.-]+)*$/.test(v) || v.split('/').some(part => part === '.' || part === '..')) {
    throw new StructureConfigError('"review.document" must be a file path from the repository root, of letters, digits, ".", "_", "-" and "/"');
  }
  return v;
}

function objectAt(v: unknown, where: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new StructureConfigError(`${where} must be an object`);
  return v as Record<string, unknown>;
}

function nonEmpty(v: unknown, where: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new StructureConfigError(`${where} must be a non-empty string`);
  return v.trim();
}

function stringList(v: unknown, where: string): string[] {
  if (!Array.isArray(v) || v.some(s => typeof s !== 'string' || s.trim() === '')) throw new StructureConfigError(`${where} must be a list of non-empty strings`);
  return (v as string[]).map(s => s.trim());
}

function parseServerGuards(v: unknown): ServerGuard[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new StructureConfigError('"server_guards" must be a list');
  return v.map((g, i) => {
    const o = objectAt(g, `server_guards[${i}]`);
    return {files: nonEmpty(o.files, `server_guards[${i}].files`), must_import: nonEmpty(o.must_import, `server_guards[${i}].must_import`)};
  });
}

function parseBoundaries(v: unknown): Boundary[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new StructureConfigError('"boundaries" must be a list');
  const out = v.map((b, i): Boundary => {
    const where = `boundaries[${i}]`;
    const o = objectAt(b, where);
    const boundary: Boundary = {
      name: nonEmpty(o.name, `${where}.name`),
      paths: stringList(o.paths, `${where}.paths`),
      may_import: o.may_import === undefined ? [] : stringList(o.may_import, `${where}.may_import`),
    };
    if (o.external !== undefined) boundary.external = stringList(o.external, `${where}.external`);
    return boundary;
  });
  const names = out.map(b => b.name);
  if (new Set(names).size !== names.length) throw new StructureConfigError('boundary names must be unique');
  for (const b of out) for (const n of b.may_import) if (!names.includes(n)) throw new StructureConfigError(`boundary ${b.name} may_import names unknown boundary ${n}`);
  return out;
}

function parseIndicator(v: unknown): FileLengthIndicator {
  const out = {...DEFAULTS.file_length_indicator};
  if (v === undefined) return out;
  const o = objectAt(v, '"file_length_indicator"');
  for (const key of Object.keys(o)) if (key !== 'source' && key !== 'tests') throw new StructureConfigError(`unknown key "file_length_indicator.${key}"`);
  for (const key of ['source', 'tests'] as const) {
    const n = o[key];
    if (n === undefined) continue;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw new StructureConfigError(`"file_length_indicator.${key}" must be a whole number of at least 1`);
    out[key] = n;
  }
  return out;
}

function parseExempt(v: unknown): FileLengthExemption[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new StructureConfigError('"file_length_exempt" must be a list');
  return v.map((e, i) => {
    const where = `file_length_exempt[${i}]`;
    const o = objectAt(e, where);
    for (const key of Object.keys(o)) if (key !== 'glob' && key !== 'reason') throw new StructureConfigError(`unknown key "${where}.${key}"`);
    return {glob: nonEmpty(o.glob, `${where}.glob`), reason: nonEmpty(o.reason, `${where}.reason`)};
  });
}
