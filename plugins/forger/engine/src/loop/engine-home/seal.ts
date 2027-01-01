/**
 * The engine's own folder on this machine, outside every checkout and worktree:
 * the verdict records and the key that seals them. A worker works in a checkout
 * of the project, so nothing it may edit there is a verdict `merge` accepts.
 */

import {createHash, createHmac, randomBytes, timingSafeEqual} from 'crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'fs';
import {homedir} from 'os';
import {basename, dirname, isAbsolute, join} from 'path';

import type {VerdictRecord} from '../verify-input';

const ENGINE_HOME_VAR = 'FORGER_STATE_HOME';

/** The folder under a home directory, as a worker could name it with `~`. */
export const ENGINE_HOME_SUFFIX = '.local/state/forger';

type Env = Record<string, string | undefined>;

/** `FORGER_STATE_HOME`, else `forger` under `XDG_STATE_HOME`, else the same under the home directory. */
export function engineHome(env: Env = process.env): string {
  const own = env[ENGINE_HOME_VAR];
  if (own && isAbsolute(own)) return own;
  const xdg = env.XDG_STATE_HOME;
  return xdg && isAbsolute(xdg) ? join(xdg, 'forger') : join(homedir(), ENGINE_HOME_SUFFIX);
}

/** The verdict records of the repository whose main checkout is `loopRoot`. */
export function verdictsFolder(loopRoot: string, env: Env = process.env): string {
  const id = createHash('sha256').update(loopRoot).digest('hex').slice(0, 12);
  return join(engineHome(env), 'verdicts', `${basename(loopRoot)}-${id}`);
}

/** This machine's sealing key, made on first use and readable by its user only. */
function sealKey(env: Env): string {
  const file = join(engineHome(env), 'verdict.key');
  try {
    return readFileSync(file, 'utf-8');
  } catch {
    mkdirSync(dirname(file), {recursive: true, mode: 0o700});
    try {
      writeFileSync(file, randomBytes(32).toString('hex'), {mode: 0o600, flag: 'wx'});
    } catch (e) {
      if ((e as {code?: string}).code !== 'EEXIST') throw e;
    }
    return readFileSync(file, 'utf-8');
  }
}

function sealOf(record: VerdictRecord, env: Env): string {
  const {seal: _, ...judged} = record;
  return createHmac('sha256', sealKey(env)).update(JSON.stringify(judged)).digest('hex');
}

/** The record with the engine's seal over everything it says. */
export function sealRecord(record: VerdictRecord, env: Env = process.env): VerdictRecord {
  return {...record, seal: sealOf(record, env)};
}

/** Whether the engine on this machine wrote the record as it now reads. */
export function engineRecorded(record: VerdictRecord, env: Env = process.env): boolean {
  if (typeof record.seal !== 'string') return false;
  const given = Buffer.from(record.seal);
  const own = Buffer.from(sealOf(record, env));
  return given.length === own.length && timingSafeEqual(given, own);
}
