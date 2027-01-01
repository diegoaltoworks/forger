import {afterEach, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync} from 'fs';
import {homedir, tmpdir} from 'os';
import {join} from 'path';

import {engineHome, engineRecorded, sealRecord, verdictsFolder} from './seal';
import type {VerdictRecord} from '../verify-input';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, {recursive: true, force: true});
});
const machine = () => {
  const home = mkdtempSync(join(tmpdir(), 'forger-home-'));
  dirs.push(home);
  return {FORGER_STATE_HOME: home};
};
const record: VerdictRecord = {pr: 9, head: 'abc', ticket: 'issue-9', verifier: 'm', decision: 'block', entries: [], problems: [], at: '2026-01-01T00:00:00Z'};

describe('the engine folder', () => {
  test('is the named one, else under the XDG state folder, else under the home directory', () => {
    expect(engineHome({FORGER_STATE_HOME: '/a', XDG_STATE_HOME: '/b'})).toBe('/a');
    expect(engineHome({FORGER_STATE_HOME: 'relative', XDG_STATE_HOME: '/b'})).toBe('/b/forger');
    expect(engineHome({})).toBe(join(homedir(), '.local/state/forger'));
  });

  test('keeps two repositories of the same name apart', () => {
    expect(verdictsFolder('/a/app', {FORGER_STATE_HOME: '/s'})).not.toBe(verdictsFolder('/b/app', {FORGER_STATE_HOME: '/s'}));
  });
});

describe('the seal', () => {
  test('holds for the record as written and for nothing else', () => {
    const env = machine();
    const read = JSON.parse(JSON.stringify(sealRecord(record, env))) as VerdictRecord;
    expect(engineRecorded(read, env)).toBe(true);
    expect(engineRecorded({...read, decision: 'pass'}, env)).toBe(false);
    expect(engineRecorded({...read, head: 'def'}, env)).toBe(false);
    expect(engineRecorded(record, env)).toBe(false);
    expect(engineRecorded(read, machine())).toBe(false);
  });

  test('a key that is there and cannot be read is an error, never a new key', () => {
    const env = machine();
    mkdirSync(join(env.FORGER_STATE_HOME, 'verdict.key'));
    expect(() => sealRecord(record, env)).toThrow();
  });

  test('a key that cannot be made is an error', () => {
    const env = machine();
    const file = join(env.FORGER_STATE_HOME, 'a-file');
    writeFileSync(file, '');
    expect(() => sealRecord(record, {FORGER_STATE_HOME: file})).toThrow();
  });

  test('its key is readable by its user only', () => {
    const env = machine();
    sealRecord(record, env);
    expect(statSync(join(env.FORGER_STATE_HOME, 'verdict.key')).mode & 0o077).toBe(0);
  });
});
