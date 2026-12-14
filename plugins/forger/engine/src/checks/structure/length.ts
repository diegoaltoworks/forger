/**
 * The file length indicator. A long file is a question for whoever made it
 * longer, not a fault, so nothing here becomes a finding or enters the
 * baseline. Pure.
 */

import {globToRegExp, type Finding} from '../waivers';
import type {StructureConfig} from './config';
import type {SourceSplit} from './structure';

const FILE_LENGTH_OPINION = 'structure.file-length';

export interface LengthWarning extends Finding {
  lines: number;
  /** The branch took the file past the indicator, or made it longer while past it. */
  marked: boolean;
}

export function countLines(text: string): number {
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

/** `git diff --numstat -M` as the net lines each path gained; a renamed file is keyed by its new path. */
export function growthFrom(numstat: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of numstat.split('\n')) {
    const m = /^(\d+)\t(\d+)\t(.+)$/.exec(line);
    if (!m) continue;
    const path = (m[3] ?? '')
      .replace(/\{[^{}]* => ([^{}]*)\}/, '$1')
      .replace(/^.* => /, '')
      .replace('//', '/');
    out.set(path, Number(m[1]) - Number(m[2]));
  }
  return out;
}

/**
 * Every file over its indicator and not exempt, marked ones first. `growth`
 * gives the lines the branch added to a file: absent outside a run, null when
 * the base could not be read.
 */
export function measureLengths(
  files: SourceSplit,
  config: StructureConfig,
  read: (path: string) => string,
  growth?: ((path: string, lines: number) => number) | null
): LengthWarning[] {
  const exempt = config.file_length_exempt.map(e => globToRegExp(e.glob));
  const kinds = [
    {paths: files.sources, indicator: config.file_length_indicator.source},
    {paths: files.tests, indicator: config.file_length_indicator.tests},
  ];
  const out: LengthWarning[] = [];
  for (const {paths, indicator} of kinds) {
    for (const file of paths) {
      if (exempt.some(re => re.test(file))) continue;
      const lines = countLines(read(file));
      if (lines <= indicator) continue;
      const added = growth ? growth(file, lines) : 0;
      const was = lines - added;
      let note = '';
      if (growth === null) note = '; the base could not be read, so growth is not known';
      else if (added > 0) note = `; this branch ${was > indicator ? 'made it longer' : 'took it past'}, from ${was}: say in the pull request whether to split it or keep it`;
      const detail = `${lines} lines, over the indicator of ${indicator}${note}`;
      out.push({file, line: 1, rule: FILE_LENGTH_OPINION, opinion: FILE_LENGTH_OPINION, detail, lines, marked: added > 0});
    }
  }
  return out.sort((a, b) => Number(b.marked) - Number(a.marked) || a.file.localeCompare(b.file));
}
