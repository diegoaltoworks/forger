/**
 * The threat-note rule: a change on a sensitive path says, in its pull request
 * body, what can go wrong and what the change does about it. The check holds that
 * the note exists and has its parts; whether it is right is for the verifier and
 * the owner. Pure.
 */

import {globToRegExp, type Finding} from '../waivers';

const THREAT_NOTE_OPINION = 'safety.threat-note';
const THREAT_NOTE_HEADING = 'Threat note';

/** The lines under `## Threat note`, up to the next heading, with comments and `<placeholder>` lines dropped. */
function threatNoteLines(body: string): string[] | undefined {
  const lines = body.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const start = lines.findIndex(l => new RegExp(`^##[ \\t]+${THREAT_NOTE_HEADING}[ \\t]*$`, 'i').test(l));
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(l => /^#{1,6}[ \t]/.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).map(l => l.trim()).filter(l => l !== '' && !/^<[^>]*>$/.test(l));
}

interface Threat {
  risk: string;
  done: string;
}

/** A thing that can go wrong is a list item `what can go wrong: what the change does about it`. */
function parseItem(line: string): Threat | undefined {
  const m = /^(?:[-*+]|\d+[.)])[ \t]+(.*)$/.exec(line);
  if (!m) return undefined;
  const body = m[1] ?? '';
  const i = body.indexOf(':');
  const threat = i === -1 ? {risk: body.trim(), done: ''} : {risk: body.slice(0, i).trim(), done: body.slice(i + 1).trim()};
  return threat.risk === '' ? undefined : threat;
}

function sensitiveTouched(paths: string[], sensitive: string[]): string[] {
  const res = sensitive.map(globToRegExp);
  return paths.filter(p => res.some(re => re.test(p)));
}

export function checkThreatNote(paths: string[], sensitive: string[], body: string): Finding[] {
  const touched = sensitiveTouched(paths, sensitive);
  if (touched.length === 0) return [];
  const make = (rule: string, detail: string): Finding => ({file: touched[0] ?? '', line: 1, rule, opinion: THREAT_NOTE_OPINION, detail: `${detail} (sensitive paths touched: ${touched.join(', ')})`});
  const lines = threatNoteLines(body);
  if (lines === undefined) return [make('threat-note-missing', `the pull request body has no \`## ${THREAT_NOTE_HEADING}\` section`)];
  const items = lines.map(parseItem).filter((t): t is Threat => t !== undefined);
  if (items.length === 0) {
    return [make('threat-note-empty', `the \`## ${THREAT_NOTE_HEADING}\` section lists nothing that can go wrong; add an item \`what can go wrong: what the change does about it\``)];
  }
  return items.filter(t => t.done === '').map(t => make('threat-without-mitigation', `"${t.risk}" has nothing said about what the change does about it`));
}
