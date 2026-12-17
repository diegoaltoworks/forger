import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {COMMAND_PLUGIN_FOLDER_REF} from './line';

const COMMANDS = join(import.meta.dir, '..', '..', '..', 'commands');

describe('command files', () => {
  test('every command file resolves the engine as the hook line does', () => {
    const files = readdirSync(COMMANDS).filter((f) => f.endsWith('.md'));
    expect(files.length).toBeGreaterThan(0);
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(COMMANDS, f), 'utf8').replaceAll(COMMAND_PLUGIN_FOLDER_REF, '');
      if (/PLUGIN_ROOT/.test(text)) bad.push(f);
    }
    expect(bad).toEqual([]);
  });
});
