/** `.forger/ci.json`: its shape, its defaults and the parser that reads it once at the boundary. Pure. */

export const CI_PATH = '.forger/ci.json';

/** The only provider whose files the reader understands. */
export const READABLE_PROVIDER = 'github-actions';

export interface CiConfig {
  /** The provider that runs the pull request checks; `auto` takes it from the files in the tree. */
  provider: string;
  /** Globs of files whose runtime versions are deliberately their own. */
  ignore: string[];
}

class CiConfigError extends Error {
  constructor(problem: string) {
    super(`${CI_PATH}: ${problem}`);
  }
}

export const CI_DEFAULTS: CiConfig = {provider: 'auto', ignore: ['**/node_modules/**', '**/vendor/**', '**/dist/**', '**/build/**', '**/fixtures/**']};

export function parseCiConfig(text: string): CiConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new CiConfigError('is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new CiConfigError('must be an object');
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) if (key !== 'provider' && key !== 'ignore') throw new CiConfigError(`unknown key "${key}"`);
  const out = {...CI_DEFAULTS};
  if (obj.provider !== undefined) {
    if (typeof obj.provider !== 'string' || obj.provider.trim() === '') throw new CiConfigError('"provider" must be a non-empty string');
    out.provider = obj.provider.trim();
  }
  if (obj.ignore !== undefined) {
    if (!Array.isArray(obj.ignore) || obj.ignore.some(s => typeof s !== 'string' || s === '')) throw new CiConfigError('"ignore" must be a list of non-empty strings');
    out.ignore = obj.ignore as string[];
  }
  return out;
}
