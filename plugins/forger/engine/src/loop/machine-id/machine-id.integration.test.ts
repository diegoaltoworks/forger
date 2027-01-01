import {afterAll, expect, test} from 'bun:test';
import {mkdtempSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

import {isMachineId, machineId} from '.';

const home = mkdtempSync(join(tmpdir(), 'forger-machine-'));
afterAll(() => rmSync(home, {recursive: true, force: true}));

test('a machine keeps its id after a restart', () => {
  const env = {...process.env, FORGER_STATE_HOME: home};
  const script = `console.log((await import(${JSON.stringify(join(import.meta.dir, 'id.ts'))})).machineId())`;
  const start = () => Bun.spawnSync([process.execPath, '-e', script], {env}).stdout.toString().trim();
  const first = start();
  expect(isMachineId(first)).toBe(true);
  expect(start()).toBe(first);
  expect(machineId(env)).toBe(first);
});
