import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {join} from 'path';

import {checkCommandSlots, slotsByCommand} from './docs-slots';

const def = {
  stages: [
    {command: 'plan', slots: [{slot: 'interview'}, {slot: 'glossary'}]},
    {command: 'auto-ticket', slots: [{slot: 'test_first'}]},
    {command: 'auto-ticket', slots: [{slot: 'review'}, {slot: 'test_first'}]},
    {command: 'auto-plan', slots: []},
  ],
};
const by = slotsByCommand(def);

describe('slotsByCommand', () => {
  test('gathers a command\'s slots across its stages without repeats', () => {
    expect(by).toEqual({plan: ['interview', 'glossary'], 'auto-ticket': ['test_first', 'review'], 'auto-plan': []});
  });
});

describe('checkCommandSlots', () => {
  const cases: Array<[string, string, string, number[]]> = [
    ['a slot of its own stage passes', 'plugins/forger/commands/auto-ticket.md', 'Work in the `test_first` slot.', []],
    ['both stages of a command pass', 'plugins/forger/commands/auto-ticket.md', 'the `review` slot, then the `test_first` slot', []],
    ['another stage\'s slot fails', 'plugins/forger/commands/auto-ticket.md', 'ok\nRun the `interview` slot.', [2]],
    ['a command with no slots fails on any', 'plugins/forger/commands/auto-plan.md', 'the `review` slot', [1]],
    ['a command the definition lacks fails on any', 'plugins/forger/commands/setup.md', 'the `glossary` slot', [1]],
    ['backticks that are not a slot mention pass', 'plugins/forger/commands/setup.md', 'Run `skills --json` and read the slot.', []],
  ];
  for (const [name, file, text, lines] of cases) {
    test(name, () => {
      const found = checkCommandSlots(file, text, by);
      expect(found.map(f => f.line)).toEqual(lines);
      for (const f of found) expect(f.detail).toContain('names the slot');
    });
  }
});

const commandText = (name: string): string => readFileSync(join(import.meta.dir, '../../../../commands', `${name}.md`), 'utf-8').replace(/\s+/g, ' ');

describe('how the commands ask the owner', () => {
  test('the desk command shows the overview before the first question', () => {
    const text = commandText('desk');
    const overview = text.indexOf('## 2. The overview, before the first question');
    expect(overview).toBeGreaterThan(-1);
    for (const heading of ['## 3. One answer for a group', '## 4. One item at a time']) expect(text.indexOf(heading)).toBeGreaterThan(overview);
    expect(text).toContain('`decision_view` slot');
  });

  test('the desk command records each item of an accepted group with its own command', () => {
    const text = commandText('desk');
    expect(text).toContain('record each item of an accepted group with its own command');
    expect(text).toContain('never covers an item that needs thought, an item that was not shown');
  });

  test('desk, plan and work link to the writing guide for questions to the owner', () => {
    for (const name of ['desk', 'plan', 'work']) expect(commandText(name)).toContain('(../packs/base/files/writing.md#questions-to-the-owner)');
    expect(readFileSync(join(import.meta.dir, '../../../../packs/base/files/writing.md'), 'utf-8')).toContain('## Questions to the owner');
  });
});
