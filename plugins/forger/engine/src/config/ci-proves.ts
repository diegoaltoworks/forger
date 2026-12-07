/** A criterion command and the CI checks that, all successful on a head, prove it. */
export interface CiProof {
  command: string;
  checks: string[];
}

const text = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';

/** Throws unless every entry has a command and at least one check name. Pure. */
export function validateCiProves(value: unknown): asserts value is CiProof[] {
  if (!Array.isArray(value)) throw new Error(`verify.ci_proves must be a list, got ${JSON.stringify(value)}`);
  value.forEach((entry: Partial<CiProof> | null, i) => {
    const checks = entry?.checks;
    if (!text(entry?.command) || !Array.isArray(checks) || checks.length === 0 || !checks.every(text)) {
      throw new Error(`verify.ci_proves[${i}] must have a "command" and at least one name in "checks", got ${JSON.stringify(entry)}`);
    }
  });
}
