import {createHash, randomBytes} from 'crypto';
import {linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'fs';
import {hostname} from 'os';
import {join} from 'path';

import {engineHome} from '../engine-home/seal';

const ID = /^m-[0-9a-f]{16}$/;

export const isMachineId = (host: string): boolean => ID.test(host);

const newId = (): string => `m-${randomBytes(8).toString('hex')}`;

let unsaved: string | undefined;

function read(file: string): string | null {
  try {
    const id = readFileSync(file, 'utf-8').trim();
    return isMachineId(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * This machine's random id, made on first use. There is one file for each host name, because
 * machines that share a home folder must not share an id: each would take the other's pids for its own.
 */
export function machineId(env: Record<string, string | undefined> = process.env, host: string = hostname()): string {
  const dir = join(engineHome(env), 'machines');
  const file = join(dir, createHash('sha256').update(host).digest('hex').slice(0, 16));
  const known = read(file);
  if (known !== null) return known;
  const id = newId();
  const draft = `${file}.${id}`;
  try {
    mkdirSync(dir, {recursive: true, mode: 0o700});
    writeFileSync(draft, `${id}\n`, {mode: 0o600});
    try {
      // A link fails when another process was first, and never shows a half-written file.
      linkSync(draft, file);
    } catch {
      if (read(file) === null) renameSync(draft, file);
    }
    return read(file) ?? id;
  } catch {
    // With no folder to keep it in, the id lasts as long as the process: its lease then expires as another machine's would.
    return (unsaved ??= id);
  } finally {
    try {
      rmSync(draft, {force: true});
    } catch {
      // the folder itself could not be made, so there is no draft
    }
  }
}

/** The name a lease held before machines had ids. Compared on this machine, never written. */
export const oldHostName = (): string => hostname();
