import {afterAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'fs';
import {hostname, tmpdir} from 'os';
import {join} from 'path';

import {isMachineId, leaseIdentity, machineId, pathCleaner, publicHolder} from '.';

const root = mkdtempSync(join(tmpdir(), 'forger-machine-'));
afterAll(() => rmSync(root, {recursive: true, force: true}));
let n = 0;
const machine = () => ({FORGER_STATE_HOME: join(root, String(n++))});

describe('machineId', () => {
  test('is random and says nothing of the host name', () => {
    const [a, b] = [machineId(machine(), 'desk'), machineId(machine(), 'desk')];
    expect(a).not.toBe(b);
    expect(isMachineId(a)).toBe(true);
    expect(isMachineId('desk')).toBe(false);
  });

  test('two machines that share one home folder have two ids', () => {
    const env = machine();
    expect(machineId(env, 'desk')).not.toBe(machineId(env, 'laptop'));
    expect(machineId(env, 'desk')).toBe(machineId(env, 'desk'));
  });

  test('a damaged id file is made again', () => {
    const env = machine();
    machineId(env, 'desk');
    const dir = join(env.FORGER_STATE_HOME, 'machines');
    writeFileSync(join(dir, readdirSync(dir)[0]!), '');
    const made = machineId(env, 'desk');
    expect(isMachineId(made)).toBe(true);
    expect(machineId(env, 'desk')).toBe(made);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  test('a folder that cannot be written gives one id for the life of the process', () => {
    const file = join(root, 'a-file');
    writeFileSync(file, '');
    const env = {FORGER_STATE_HOME: file};
    expect(isMachineId(machineId(env))).toBe(true);
    expect(machineId(env)).toBe(machineId(env));
  });
});

describe('the lease identity', () => {
  test('holds the id, the pid and the configured name, and keeps the host name apart', () => {
    const {oldHost, ...pushed} = leaseIdentity('build box');
    expect(oldHost).toBe(hostname());
    expect(pushed).toMatchObject({host: machineId(), name: 'build box'});
    expect(pushed.self).toStartWith(`${machineId()}:${process.pid}:`);
  });

  test('only this folder reads the host name', () => {
    const src = join(import.meta.dir, '..', '..');
    const users = [...new Bun.Glob('**/*.ts').scanSync(src)]
      .filter(f => !f.endsWith('.test.ts') && /\bhostname\b[^;\n]*\bfrom ['"](?:node:)?os['"]|\bos\.hostname\b/.test(readFileSync(join(src, f), 'utf-8')));
    expect(users).toEqual(['loop/machine-id/id.ts']);
  });
});

test('a holder in the old form is told without its host name', () => {
  expect(publicHolder('desk:42:ab12cd34')).toBe('unnamed machine:42:ab12cd34');
  const id = machineId();
  expect(publicHolder(`${id}:42:ab12cd34`)).toBe(`${id}:42:ab12cd34`);
});

test('paths are cleaned under the name the folder is opened by and under its real one', () => {
  const real = join(root, 'real', 'someone');
  mkdirSync(join(real, 'repo'), {recursive: true});
  const link = join(root, 'link');
  symlinkSync(real, link);
  const clean = pathCleaner(join(link, 'repo'), link);
  expect(clean(`${link}/repo/a ${real}/repo/b ${link}/c ${real}/d`)).toBe('a b ~/c ~/d');
});
