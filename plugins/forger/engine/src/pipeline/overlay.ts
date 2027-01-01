import {CONTRACT_NAMES} from './contracts';
import type {Definition, Stage, StageSlot} from './types';

export interface Merged {
  definition: Definition;
  /** Stages the overlay disabled, so a plan can say they are off rather than missing. */
  disabled: string[];
  /** The slots the overlay added, with the command of their stage, whether or not the stage is disabled. */
  added: Array<{slot: string; command: string}>;
  /** Overlay content that names nothing or is malformed; reported, never silently dropped. */
  problems: string[];
}

const OVERLAY_KEYS = ['disable', 'add', 'gates'];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function text(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}

/**
 * The default definition with the project's overlay applied. Pure; never reorders stages.
 * An added slot takes the place of a shipped slot of its name in the same stage, so it never runs twice.
 */
export function mergeOverlay(definition: Definition, overlay: unknown): Merged {
  const problems: string[] = [];
  if (overlay === undefined || overlay === null) return {definition, disabled: [], added: [], problems};
  if (!isObject(overlay)) return {definition, disabled: [], added: [], problems: ['overlay: must be an object']};
  for (const key of Object.keys(overlay)) if (!OVERLAY_KEYS.includes(key)) problems.push(`overlay: unknown key "${key}"`);

  const known = new Set(definition.stages.map(s => s.id));
  const disabled = new Set<string>();
  const added = new Map<string, StageSlot[]>();
  const gates = new Map<string, string>();

  const disable = overlay.disable;
  if (disable !== undefined) {
    if (!Array.isArray(disable)) problems.push('overlay.disable: must be a list of stage ids');
    else
      for (const id of disable) {
        if (typeof id === 'string' && known.has(id)) disabled.add(id);
        else problems.push(`overlay.disable: unknown stage "${String(id)}"`);
      }
  }

  const add = overlay.add;
  if (add !== undefined) {
    if (!Array.isArray(add)) problems.push('overlay.add: must be a list of {stage, slot}');
    else
      for (const [i, entry] of add.entries()) {
        const where = `overlay.add[${i}]`;
        if (!isObject(entry) || !text(entry.stage) || !isObject(entry.slot)) { problems.push(`${where}: needs a stage and a slot object`); continue; }
        if (!known.has(entry.stage)) { problems.push(`${where}: unknown stage "${entry.stage}"`); continue; }
        const slot = entry.slot;
        if (!text(slot.slot) || !text(slot.contract)) { problems.push(`${where}: the slot needs a slot name and a contract`); continue; }
        if (!(CONTRACT_NAMES as readonly string[]).includes(slot.contract)) { problems.push(`${where}: unknown contract "${slot.contract}"`); continue; }
        added.set(entry.stage, [...(added.get(entry.stage) ?? []), slot as unknown as StageSlot]);
      }
  }

  const replaced = overlay.gates;
  if (replaced !== undefined) {
    if (!isObject(replaced)) problems.push('overlay.gates: must map a stage id to a gate command');
    else
      for (const [id, gate] of Object.entries(replaced)) {
        if (!known.has(id)) problems.push(`overlay.gates: unknown stage "${id}"`);
        else if (!text(gate)) problems.push(`overlay.gates.${id}: must be a command`);
        else gates.set(id, gate);
      }
  }

  const stages = definition.stages
    .filter(s => !disabled.has(s.id))
    .map((s): Stage => {
      const own = added.get(s.id) ?? [];
      const kept = s.slots.filter(shipped => !own.some(a => a.slot === shipped.slot));
      return {...s, slots: [...kept, ...own], gate: gates.get(s.id) ?? s.gate};
    });
  const listed = definition.stages.flatMap(s => (added.get(s.id) ?? []).map(a => ({slot: a.slot, command: s.command})));
  return {definition: {...definition, stages}, disabled: [...disabled], added: listed, problems};
}

;
