/**
 * Whether a criterion only says a `forger check` command passes. Pure. The text
 * comes from a ticket, so the match is strict: `check` alone, with arguments
 * that write nothing and hold nothing a shell reads, and no further claim that
 * an exit code could not answer.
 */

export interface ForgerCheck {
  /** The command as the criterion writes it. */
  written: string;
  /** The engine script the criterion names, inside the copy; null for the engine that is verifying. */
  script: string | null;
  /** What follows `check`. */
  args: string[];
}

const CRITERION = /^\s*`([^`]+)`\s+(?:exits\s+(?:with\s+)?(?:0|zero)|passes|succeeds|is\s+(?:clean|green))\s*\.?\s*$/i;
const ARGUMENT = /^(?:[a-z][a-z0-9-]*|--json|--summary)$/;
const SCRIPT = /^(?:[A-Za-z0-9_.-]+\/)+work\.ts$/;

export function forgerCheckOf(text: string): ForgerCheck | null {
  const written = CRITERION.exec(text)?.[1]?.trim();
  if (!written) return null;
  const words = written.split(/\s+/);
  const bun = words[0] === 'bun';
  const [program = '', verb, ...args] = bun ? words.slice(1) : words;
  if (verb !== 'check' || !args.every(a => ARGUMENT.test(a))) return null;
  if (program === 'work.ts' || (program === 'forger' && !bun)) return {written, script: null, args};
  if (!bun || !SCRIPT.test(program) || program.split('/').includes('..')) return null;
  return {written, script: program, args};
}
