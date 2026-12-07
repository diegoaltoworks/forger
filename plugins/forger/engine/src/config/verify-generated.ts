/**
 * The default of `verify.generated`: files nobody writes by hand. SVG is left out
 * because it is often written, and a raster image git sees as binary is summarised anyway.
 */
export const DEFAULT_GENERATED: string[] = [
  ...['bun.lock', 'bun.lockb', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'uv.lock', 'poetry.lock', 'Pipfile.lock', 'Cargo.lock', 'Gemfile.lock', 'composer.lock', 'go.sum'].map(f => `**/${f}`),
  ...['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'tiff'].map(ext => `**/*.${ext}`),
];

/** Throws unless the value is a list of non-empty globs. Pure. */
export function validateGenerated(value: unknown): asserts value is string[] {
  if (!Array.isArray(value) || !value.every(g => typeof g === 'string' && g.trim() !== '')) {
    throw new Error(`verify.generated must be a list of globs, got ${JSON.stringify(value)}`);
  }
}
