/**
 * Telling the owner: which queued items are new to them, which go at once and
 * which wait for the digest. What was told is read back from the loop's events,
 * so it outlives the supervisor. Pure over the injected channels.
 */

import type {TerminalEvent} from '../../loop';
import type {CommandResult} from '../../ports';
import {RESUMED_ITEM} from './resumed';
import type {ItemKind, QueuedItem} from './tick';

const URGENT: readonly ItemKind[] = ['halt', 'timeout', 'start_failed', 'restart_limit', 'remote_unreachable', 'drafts_not_filed'];

/** Whether `e` ends the occurrence `item` was told about, so the same words later are news. */
function endsOccurrence(item: QueuedItem, e: TerminalEvent): boolean {
  if (item.kind === 'halt' || item.kind === 'timeout') return e.event === 'halt_cleared' || e.event === 'recovered';
  if (item.kind === 'start_failed' || item.kind === 'restart_limit' || item.kind === 'remote_unreachable') return e.event === 'picked' || e.event === 'merged';
  return item.ticket !== null && e.ticket === item.ticket && (e.event === 'picked' || e.event === 'answered');
}

function alreadyTold(item: QueuedItem, events: TerminalEvent[]): boolean {
  const since = events.slice(events.findLastIndex(e => endsOccurrence(item, e)) + 1);
  const told = since.filter(e => e.event === 'owner_told' && e.item === item.kind && e.ticket === item.ticket);
  // Items with no ticket can stand side by side under one kind, so any of their texts counts.
  return item.ticket === null ? told.some(e => e.reason === item.text) : told.at(-1)?.reason === item.text;
}

function digestDue(events: TerminalEvent[], now: Date, minutes: number): boolean {
  const last = events.findLast(e => e.event === 'owner_told' && e.item !== RESUMED_ITEM && !URGENT.includes(e.item as ItemKind));
  return last === undefined || now.getTime() - Date.parse(last.at) >= minutes * 60_000;
}

export interface Telling {
  items: QueuedItem[];
  events: TerminalEvent[];
  now: Date;
  digestMinutes: number;
  digest: () => string;
  /** Writes on the loop's status issue; null for a loop without one. */
  comment: ((text: string) => void) | null;
  /** Runs the owner's notify command; null when none is configured. */
  notify: ((text: string) => CommandResult) | null;
  record: (item: QueuedItem) => void;
  warn: (message: string) => void;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** True when at least one channel took the text. */
function send(t: Telling, text: string): boolean {
  let told = false;
  if (t.comment) {
    try {
      t.comment(text);
      told = true;
    } catch (err) {
      t.warn(`the status issue could not be written: ${message(err)}`);
    }
  }
  if (t.notify) {
    try {
      const r = t.notify(text);
      if (r.exitCode === 0) told = true;
      else t.warn(`supervise.notify_command failed with exit ${r.exitCode}: ${r.stderr}`);
    } catch (err) {
      t.warn(`supervise.notify_command failed: ${message(err)}`);
    }
  }
  return told;
}

export function tellOwner(t: Telling): void {
  if (!t.comment && !t.notify) return;
  const fresh = t.items.filter(i => !alreadyTold(i, t.events));
  for (const item of fresh.filter(i => URGENT.includes(i.kind))) {
    if (send(t, `${item.kind}${item.ticket ? ` ${item.ticket}` : ''} - ${item.text}`)) t.record(item);
  }
  const rest = fresh.filter(i => !URGENT.includes(i.kind));
  if (rest.length === 0 || !digestDue(t.events, t.now, t.digestMinutes)) return;
  let text: string;
  try {
    text = t.digest();
  } catch (err) {
    t.warn(`the digest could not be written: ${message(err)}`);
    return;
  }
  if (send(t, text)) for (const item of rest) t.record(item);
}
