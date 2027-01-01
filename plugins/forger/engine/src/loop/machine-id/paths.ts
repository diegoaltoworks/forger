import {realpathSync} from 'fs';
import {homedir} from 'os';

import {postable} from '../halt-label';

function names(path: string): string[] {
  try {
    return [...new Set([path, realpathSync(path)])];
  } catch {
    return [path];
  }
}

/** Takes this machine's folders out of a text that leaves it: the project folder becomes `.` and the home folder `~`. */
export function pathCleaner(root: string, home: string = homedir()): (text: string) => string {
  const roots = names(root);
  const homes = names(home);
  return text => {
    // Every root goes before any home, or a project under the home folder would read `~/project`.
    const local = roots.reduce((out, r) => postable(out, r, ''), text);
    return homes.reduce((out, h) => postable(out, '', h), local);
  };
}
