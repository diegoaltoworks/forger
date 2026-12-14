import {describe, expect, test} from 'bun:test';

import {FLAGS} from './flags';
import {GROUPS, renderCommandHelp} from './help';
import {COMMANDS, findCommand, renderHelp} from './registry';

describe('the command registry', () => {
  test('names are unique', () => {
    const names = COMMANDS.map(c => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  test('every flag a command reads is in the parse table', () => {
    for (const c of COMMANDS) for (const f of c.flags) expect(Object.keys(FLAGS)).toContain(f);
  });

  test('the overview lists every command once, under its group, in registry order', () => {
    const lines = renderHelp().split('\n');
    const listed = lines.filter(l => /^ {2}\S/.test(l)).map(l => l.trim().split(/\s+/)[0]);
    expect(listed).toEqual(COMMANDS.map(c => c.name));
    for (const g of GROUPS) {
      const at = lines.indexOf(`${g.title}:`);
      const members = COMMANDS.filter(c => c.group === g.id).map(c => c.name);
      expect(lines.slice(at + 1, at + 1 + members.length).map(l => l.trim().split(/\s+/)[0])).toEqual(members);
    }
  });

  test('every line of the overview and of each command\'s help fits in 80 columns', () => {
    for (const line of renderHelp().split('\n')) expect(line.length).toBeLessThanOrEqual(80);
    for (const c of COMMANDS) for (const line of renderCommandHelp(c).split('\n')) expect({c: c.name, line, ok: line.length <= 80}).toEqual({c: c.name, line, ok: true});
  });

  test('an unknown name finds nothing', () => {
    expect(findCommand('status')?.name).toBe('status');
    expect(findCommand('nope')).toBeUndefined();
  });
});
