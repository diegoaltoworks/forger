import type {PipelinePlan, PlannedSlot} from './resolve';

/** Escapes a label for a quoted mermaid node so a quote, bracket or pipe cannot end it early. */
export function escapeLabel(text: string): string {
  const map: Record<string, string> = {'#': '#35;', '"': '#quot;', '[': '#91;', ']': '#93;', '|': '#124;', '<': '#lt;', '>': '#gt;', '&': '#38;', '\n': ' ', '\r': ' '};
  return text.replace(/[#"[\]|<>&\n\r]/g, c => map[c]);
}

function base(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

/** What fills a slot: `builtin`, the skill's name, or the file's name without its folder. */
function filler(slot: PlannedSlot): string {
  if (slot.invoke === 'skill' && slot.target !== null) return slot.target;
  if (slot.invoke === 'file' && slot.target !== null) return base(slot.target);
  return 'builtin';
}

/** The resolved pipeline as one mermaid flowchart: a box per stage, a rounded node per slot that runs, a hexagon per gate. Pure. */
export function renderMermaid(plan: PipelinePlan): string {
  const lines = ['flowchart TD'];
  let previous: string | null = null;
  const link = (to: string): void => {
    if (previous !== null) lines.push(`  ${previous} --> ${to}`);
    previous = to;
  };
  plan.stages.forEach((stage, i) => {
    const head = `s${i}`;
    lines.push(`  ${head}["${escapeLabel(`${stage.id} (${stage.command})`)}"]`);
    link(head);
    stage.slots.forEach((slot, j) => {
      const id = `s${i}_k${j}`;
      const on = slot.on ? ` on ${slot.on}` : '';
      lines.push(`  ${id}("${escapeLabel(`${slot.slot}${on}: ${filler(slot)}`)}")`);
      link(id);
    });
    if (stage.gate !== '') {
      const id = `s${i}_g`;
      lines.push(`  ${id}{{"${escapeLabel(`gate: ${stage.gate}`)}"}}`);
      link(id);
    }
  });
  return lines.join('\n');
}
