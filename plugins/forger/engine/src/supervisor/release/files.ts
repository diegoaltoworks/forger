/** Reading, writing and checking the version in the configured files. Pure over an injected file port. */

import {entryNotes, firstEntryVersion, summaryProblems} from './changelog';

export interface ReleaseFile {
  path: string;
  key: string;
}

export interface FilePort {
  read(path: string): string | null;
  write(path: string, text: string): void;
}

function versionIn(text: string, key: string): string | null {
  try {
    const v = (JSON.parse(text) as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** Every file's version; throws naming a file that is missing or holds no string at its key. */
export function readVersions(files: ReleaseFile[], fs: FilePort): {path: string; version: string}[] {
  return files.map(f => {
    const text = fs.read(f.path);
    if (text === null) throw new Error(`${f.path} does not exist`);
    const version = versionIn(text, f.key);
    if (version === null) throw new Error(`${f.path} holds no string at "${f.key}"`);
    return {path: f.path, version};
  });
}

/** The text with the key's value replaced, the rest of the file as it was. */
function withVersion(text: string, key: string, version: string): string | null {
  const pattern = new RegExp(`("${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:\\s*)"[^"]*"`);
  return pattern.test(text) ? text.replace(pattern, (_m, head: string) => `${head}"${version}"`) : null;
}

export function writeVersions(files: ReleaseFile[], version: string, fs: FilePort): void {
  for (const f of files) {
    const text = fs.read(f.path);
    const next = text === null ? null : withVersion(text, f.key, version);
    if (next === null) throw new Error(`${f.path} has no "${f.key}" to write`);
    fs.write(f.path, next);
  }
}

const TAG = /v\d+\.\d+\.\d+/g;

/** The text with every `v<from>` replaced by `v<to>`; null when it names no `v<from>`. */
function withTag(text: string, from: string, to: string): string | null {
  const tag = `v${from}`;
  const pattern = new RegExp(`${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\d.]*\\d)`, 'g');
  return pattern.test(text) ? text.replace(pattern, `v${to}`) : null;
}

/** Rewrites the tag in each pinned file and returns the paths it wrote; a file that names no `v<from>` is an error. */
export function writePins(pins: string[], from: string, to: string, fs: FilePort): string[] {
  const written: string[] = [];
  for (const path of pins) {
    const text = fs.read(path);
    if (text === null) throw new Error(`${path} does not exist`);
    const next = withTag(text, from, to);
    if (next === null) throw new Error(`${path} names no v${from} to replace`);
    if (next !== text) fs.write(path, next);
    written.push(path);
  }
  return written;
}

/** What differs from `version`: each file that holds another, the changelog when its first entry is for another or lacks its summary, and each pinned file that names another version's tag. */
export function checkVersions(files: ReleaseFile[], changelog: string, version: string, fs: FilePort, pins: string[] = []): string[] {
  const out: string[] = [];
  for (const f of files) {
    const text = fs.read(f.path);
    const held = text === null ? null : versionIn(text, f.key);
    if (held !== version) out.push(`${f.path} holds ${held ?? 'no version'}, not ${version}`);
  }
  for (const path of pins) {
    const text = fs.read(path);
    if (text === null) {
      out.push(`${path} does not exist`);
      continue;
    }
    const other = [...new Set(text.match(TAG) ?? [])].filter(t => t !== `v${version}`);
    if (other.length > 0) out.push(`${path} names ${other.join(', ')}, not v${version}`);
  }
  const text = fs.read(changelog);
  const first = firstEntryVersion(text);
  if (first !== version) out.push(`${changelog} starts with ${first === null ? 'no entry' : first}, not ${version}`);
  else out.push(...summaryProblems(entryNotes(text, version) ?? '').map(p => `${changelog}: the ${version} entry ${p}`));
  return out;
}
