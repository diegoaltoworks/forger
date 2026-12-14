import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'fs';
import {dirname, join, resolve} from 'path';

/** The file that lists every repository set up on this machine. */
function projectsFile(home: string): string {
  return join(home, '.forger', 'projects.json');
}

/** The recorded repository folders, in the order they were recorded; an unreadable file lists none. */
export function readProjects(home: string): string[] {
  const file = projectsFile(home);
  if (!existsSync(file)) return [];
  try {
    const v = (JSON.parse(readFileSync(file, 'utf-8')) as {projects?: unknown}).projects;
    return Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

/** Adds a repository folder to the list once; a repeat changes nothing. */
export function recordProject(home: string, root: string): void {
  const at = resolve(root);
  const known = readProjects(home);
  if (known.includes(at)) return;
  const file = projectsFile(home);
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file, JSON.stringify({projects: [...known, at]}, null, 2) + '\n');
}
