import {expect, test} from 'bun:test';
import {readFileSync} from 'fs';
import {resolve} from 'path';

import {COMMANDS, renderHelp} from '../registry';

const page = readFileSync(resolve(import.meta.dir, '../../../../../../docs/reference/using-forger-directly.md'), 'utf-8');

test('every command the help lists is named on the direct-use page', () => {
  const help = renderHelp();
  const missing = COMMANDS.filter(c => help.includes(`  ${c.name} `) && !page.includes(`\`${c.name}\``)).map(c => c.name);
  expect(missing).toEqual([]);
});
