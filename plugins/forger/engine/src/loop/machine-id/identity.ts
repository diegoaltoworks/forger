import {pidAlive} from '../lock';
import type {LocalProbe} from '../lease';
import {isMachineId, machineId, oldHostName} from './id';

export interface LeaseIdentity {
  self: string;
  host: string;
  oldHost: string;
  name?: string | undefined;
}

/** Who this process is in a lease: `self` is `<machine id>:<pid>:<nonce>`, and `name` is `state.host_name`. */
export function leaseIdentity(name?: string): LeaseIdentity {
  const host = machineId();
  return {self: `${host}:${process.pid}:${crypto.randomUUID().slice(0, 8)}`, host, oldHost: oldHostName(), name};
}

/** What tells this machine's leases, in the new form and the old one, from another's. */
export function machineProbe(): LocalProbe {
  return {host: machineId(), oldHost: oldHostName(), isAlive: pidAlive};
}

/** A holder fit for the event log: one in the old form loses its host name. */
export function publicHolder(holder: string): string {
  const [, host, rest] = /^(.+)(:\d+:[^:]*)$/.exec(holder) ?? [];
  return host === undefined || isMachineId(host) ? holder : `unnamed machine${rest}`;
}
